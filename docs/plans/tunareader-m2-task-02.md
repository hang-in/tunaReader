---
plan: tunareader-m2
task: 02
title: sqlite-vec 로드 + 벡터·FTS5 초기화
depends_on: []
parallel_group: A
---

# Task 02 — sqlite-vec 로드 + 벡터·FTS5 초기화

## Changed files

**수정**:
- `packages/db/src/client.ts` — `createDb()`에서 sqlite-vec 확장 로드 호출
- `packages/db/package.json` — deps 추가: `sqlite-vec@^0.1` (npm 패키지가 플랫폼별 네이티브 확장 제공)
- `apps/server/src/env.ts` — env 추가: `SQLITE_VEC_EXT_PATH` (선택, 비어있으면 sqlite-vec npm이 제공하는 경로)
- `apps/server/src/db.ts` — `createDb()` 호출 시 확장 로드 인자 전달 (env.SQLITE_VEC_EXT_PATH)
- `INSTALL.md` — sqlite-vec 설치·배포 절차 추가

**새 파일**:
- `packages/db/migrations/NNNN_m2_vec_fts.sql` — 가상 테이블 2개 (drizzle-kit generate로는 virtual table 불가 → **수동 작성**)
- `packages/db/src/vec.ts` — 벡터 helper (`upsertVector`, `deleteVectorsByDoc`, `searchVector`)
- `packages/db/src/fts.ts` — FTS5 helper (`upsertFts`, `deleteFtsByDoc`, `searchFts`)
- `packages/db/src/__tests__/vec-fts.spec.ts` — smoke 테스트 (sqlite-vec 로드, vector INSERT/SELECT, FTS5 INSERT/MATCH)

## Change description

### A. sqlite-vec 로드 (`client.ts`)

```ts
import Database from 'better-sqlite3';
import * as sqliteVec from 'sqlite-vec';

export interface CreateDbOptions {
  path: string;
  vecExtPath?: string;   // env.SQLITE_VEC_EXT_PATH
}

export function createDb({ path, vecExtPath }: CreateDbOptions) {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  // sqlite-vec: npm 패키지가 loadExtension() 헬퍼 제공
  try {
    if (vecExtPath) {
      db.loadExtension(vecExtPath);
    } else {
      sqliteVec.load(db);
    }
  } catch (err) {
    throw new SqliteVecLoadError(`Failed to load sqlite-vec: ${err}. Set SQLITE_VEC_EXT_PATH or install sqlite-vec npm.`);
  }
  return db;
}
export class SqliteVecLoadError extends Error {}
```

기존 `createDb(path)` 시그니처가 `string`이면 **호환 유지**를 위해 오버로드:

```ts
export function createDb(pathOrOpts: string | CreateDbOptions) {
  const opts = typeof pathOrOpts === 'string' ? { path: pathOrOpts } : pathOrOpts;
  // ...
}
```

호출부(`packages/db/src/migrate.ts`, `apps/server/src/db.ts`)도 옵션 객체 전달로 갱신.

### B. 가상 테이블 마이그레이션

`packages/db/migrations/NNNN_m2_vec_fts.sql`:

```sql
-- 벡터 테이블 (1024-dim BGE-M3)
CREATE VIRTUAL TABLE IF NOT EXISTS chunks_vec USING vec0(
  chunk_id TEXT PRIMARY KEY,
  embedding FLOAT[1024]
);

-- FTS5 (tokens 컬럼만 인덱싱, chunk_id는 쿼리 조인용 UNINDEXED)
CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
  chunk_id UNINDEXED,
  tokens,
  content=''
);
```

- `content=''` → 외부 컨텐츠 모드 비활성(저장 공간 절약). `tokens` 컬럼에 kiwipiepy 토큰화 결과를 공백 join하여 저장
- **마이그레이션 적용 시 sqlite-vec이 이미 로드되어 있어야 함**. `migrate.ts`가 `createDb(..., vecExtPath)`로 확장 로드 후 SQL 실행하도록 수정
- drizzle-kit은 virtual table 생성 SQL을 자동 생성하지 않으므로 **이 SQL은 수동 관리**. 파일명 prefix는 drizzle 기본 형식에 맞춤(예: `0003_m2_vec_fts.sql`), 숫자 증분은 Task 01의 번호 다음으로

### C. `packages/db/src/vec.ts`

```ts
export interface VecSearchHit { chunkId: string; distance: number; }

export function upsertVector(db: Database, chunkId: string, embedding: Float32Array | number[]): void {
  const emb = embedding instanceof Float32Array ? embedding : new Float32Array(embedding);
  const buf = Buffer.from(emb.buffer, emb.byteOffset, emb.byteLength);
  db.prepare(`INSERT INTO chunks_vec(chunk_id, embedding) VALUES (?, ?)
              ON CONFLICT(chunk_id) DO UPDATE SET embedding=excluded.embedding`).run(chunkId, buf);
}

export function deleteVectorsByDoc(db: Database, documentId: string): void {
  // chunks_vec는 document_id를 모르므로 document_chunks를 조인
  db.prepare(`DELETE FROM chunks_vec WHERE chunk_id IN (
    SELECT id FROM document_chunks WHERE document_id = ?
  )`).run(documentId);
}

export function searchVector(db: Database, queryEmbedding: Float32Array | number[], documentId: string, topK: number): VecSearchHit[] {
  const emb = queryEmbedding instanceof Float32Array ? queryEmbedding : new Float32Array(queryEmbedding);
  const buf = Buffer.from(emb.buffer, emb.byteOffset, emb.byteLength);
  // sqlite-vec MATCH 구문 + document_chunks JOIN으로 문서 스코프 제한
  const rows = db.prepare(`
    SELECT v.chunk_id AS chunkId, v.distance
    FROM chunks_vec v
    JOIN document_chunks c ON c.id = v.chunk_id
    WHERE v.embedding MATCH ? AND c.document_id = ?
    ORDER BY v.distance ASC
    LIMIT ?
  `).all(buf, documentId, topK) as VecSearchHit[];
  return rows;
}
```

- sqlite-vec `MATCH` 구문은 K-NN 반환. 실제 구문은 sqlite-vec 버전에 따라 `k=?` 명시가 필요할 수 있음 — 구현 시 README 확인
- `embedding` 컬럼은 BLOB로 저장되며 Float32 리틀엔디언

### D. `packages/db/src/fts.ts`

```ts
export interface FtsSearchHit { chunkId: string; rank: number; }

export function upsertFts(db: Database, chunkId: string, tokens: string): void {
  // FTS5 content=''는 INSERT만 허용. 재임베딩 시 deleteFtsByDoc 먼저
  db.prepare(`INSERT INTO chunks_fts(chunk_id, tokens) VALUES (?, ?)`).run(chunkId, tokens);
}

export function deleteFtsByDoc(db: Database, documentId: string): void {
  db.prepare(`DELETE FROM chunks_fts WHERE chunk_id IN (
    SELECT id FROM document_chunks WHERE document_id = ?
  )`).run(documentId);
}

export function searchFts(db: Database, tokens: string, documentId: string, topK: number): FtsSearchHit[] {
  const rows = db.prepare(`
    SELECT f.chunk_id AS chunkId, bm25(chunks_fts) AS rank
    FROM chunks_fts f
    JOIN document_chunks c ON c.id = f.chunk_id
    WHERE chunks_fts MATCH ? AND c.document_id = ?
    ORDER BY rank ASC
    LIMIT ?
  `).all(tokens, documentId, topK) as FtsSearchHit[];
  return rows;
}
```

- FTS5의 `bm25()`는 낮을수록 관련성 높음. rank는 RRF 계산 시 그대로 순위로 사용 (Task 06)

### E. 테스트 (`vec-fts.spec.ts`)

```ts
it('loads sqlite-vec and does vector upsert/search', () => {
  const db = createDb({ path: ':memory:' });
  runMigrations(db); // Task 01 + Task 02 SQL 적용

  // 더미 document + chunk insert
  db.exec(`INSERT INTO users(...) VALUES(...);
           INSERT INTO documents(...) VALUES(...);
           INSERT INTO document_chunks(id, document_id, chunk_index, section_path, md_offset_start, md_offset_end, page_start, page_end, text, token_count, block_ids_json, created_at) VALUES('c1', 'd1', 0, 'intro', 0, 10, 1, 1, 'hello', 5, '[]', 0);`);
  const vec = new Float32Array(1024).fill(0); vec[0] = 1;
  upsertVector(db, 'c1', vec);
  const hits = searchVector(db, vec, 'd1', 5);
  expect(hits[0].chunkId).toBe('c1');
});

it('inserts and searches FTS5', () => {
  const db = createDb({ path: ':memory:' });
  runMigrations(db);
  // document + chunks insert 생략 (위와 유사)
  upsertFts(db, 'c1', '금융 보고서 현금흐름');
  const hits = searchFts(db, '현금흐름', 'd1', 5);
  expect(hits.length).toBe(1);
});
```

### F. INSTALL.md 업데이트

```
## sqlite-vec

- Node 서버가 실행될 머신에 sqlite-vec 확장이 필요합니다.
- 기본: `sqlite-vec` npm 패키지가 플랫폼별 바이너리를 제공(linux-x64, linux-arm64, darwin-arm64 등)
- 대안: 시스템에 `.so`를 설치하고 `SQLITE_VEC_EXT_PATH=/usr/local/lib/vec0.so`로 지정
- Ubuntu 예시: (pnpm install 시 자동), 문제 발생 시 수동 빌드 또는 GitHub Release 다운로드
```

## Dependencies

- **선행 Task**: Task 01 (document_chunks 테이블 존재가 JOIN에 필요)이 로컬 DB에 적용되어 있어야 smoke 테스트 통과. 개발 순서상 **Task 01 먼저 돌린 뒤 Task 02**를 돌리는 게 안전하지만, parallel_group A로 병렬도 가능(Developer가 한 명이면 순차)
- **npm 패키지**: `sqlite-vec@^0.1`
- **시스템**: 플랫폼 지원(linux x64/arm64, macOS arm64 기본 제공)

## Verification

```bash
# 1) 패키지 설치 확인
pnpm install
ls node_modules/sqlite-vec | head

# 2) 타입 체크
pnpm --filter @tunareader/db typecheck

# 3) 마이그레이션 적용
pnpm --filter @tunareader/db db:migrate

# 4) sqlite-vec 로드 + 가상 테이블 확인
sqlite3 data/tunareader.db << 'EOF'
.load ./node_modules/sqlite-vec/vec0
SELECT vec_version();
.schema chunks_vec
.schema chunks_fts
EOF
# 기대: vec_version 문자열 + CREATE VIRTUAL TABLE 두 개 출력

# 5) smoke 테스트
pnpm --filter @tunareader/db test
# 기대: vec-fts.spec passed

# 6) 서버 기존 테스트가 깨지지 않음 (db.ts 시그니처 변경)
pnpm --filter @tunareader/server test
# 기대: 기존 통과
```

## Risks

- **sqlite-vec 플랫폼 미지원**: ARM Linux 일부, Alpine 등에서 prebuilt 부재. 사용자 머신에 따라 `SQLITE_VEC_EXT_PATH`로 수동 빌드 경로 제공 필요
- **`content=''` FTS5 모드**: 외부 컨텐츠 모드는 INSERT/DELETE만 허용하고 UPDATE 불가 — 재임베딩 시 반드시 `deleteFtsByDoc` 후 재삽입
- **벡터 차원 고정 1024**: BGE-M3 기본. 다른 모델 도입 시 스키마 변경(virtual table 재생성) 필요. 본 Task에선 1024 하드코딩
- **`createDb` 시그니처 확장**: 기존 `createDb(path)` 호출부 모두 확인(`migrate.ts`, `apps/server/src/db.ts`, 테스트 파일들). 오버로드로 호환 유지
- **BLOB vs ndarray**: sqlite-vec은 BLOB 또는 `vec_f32()` 래퍼 문자열 둘 다 허용. 본 구현은 BLOB. Endianness 가정: 리틀엔디언(모든 지원 플랫폼 동일)
- **마이그레이션 SQL 재실행**: 재적용 시 CREATE VIRTUAL TABLE IF NOT EXISTS로 안전. drizzle-kit 마이그레이션 트래커가 수동 SQL 파일도 읽는지 재확인(기본 동작은 파일 목록 탐색)

## Scope boundary

이 Task에서 **수정 금지**:
- `packages/db/src/schema.ts` (Task 01)
- `apps/server/src/jobs/**`, `parsing/**`, `documents/**`, `auth/**` (다른 Task)
- `apps/web/**` (Task 07)
- `sidecar/py/**` (Task 03)
- `apps/server/src/env.ts`의 기존 항목 — SQLITE_VEC_EXT_PATH 추가만

이 Task가 건드리는 영역: `packages/db/src/client.ts`·`vec.ts`·`fts.ts`, `packages/db/src/migrate.ts`(createDb 옵션 전달), `packages/db/package.json` deps, `packages/db/migrations/NNNN_m2_vec_fts.sql`(수동), `apps/server/src/env.ts`(env 1개 추가), `apps/server/src/db.ts`(옵션 전달), `INSTALL.md`(섹션 추가).
