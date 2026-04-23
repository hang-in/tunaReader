---
plan: tunareader-m2
task: 01
title: DB 스키마 확장 + M1 권고 반영 + embed_jobs 테이블
depends_on: []
parallel_group: A
---

# Task 01 — DB 스키마 확장 + M1 권고 반영 + embed_jobs 테이블

## Changed files

**수정(기존)**:
- `packages/db/src/schema.ts` — 아래 변경
  1. `document_blocks.block_type`, `documents.status`, `parse_jobs.status`에 **Drizzle `check()` 명시**(M1 R2에서 수동 SQL로만 들어간 CHECK 제약을 스키마로 승격)
  2. `parse_jobs`에 `backend` TEXT 컬럼 추가(nullable, `'marker'|'docling'` 기대)
  3. 신규 테이블 `document_chunks`, `embed_jobs` 추가
- `packages/db/src/index.ts` — 신규 export 추가
- `apps/web/src/routes/documents.$id.tsx` — 이미 M1 R2에서 `validateSearch`가 `Number` 변환 수행. **본 Task에서는 수정하지 않고** 테스트만 추가

**새 파일**:
- `packages/db/migrations/NNNN_m2_schema.sql` — drizzle-kit이 `db:generate`로 생성
- `apps/web/src/__tests__/documents.$id-route.spec.tsx` — M1 권고 2: `?page=N` 파싱 테스트 (2건)

## Change description

### A. `schema.ts`에 `check()` 명시 (M1 R1)

Drizzle sqliteTable column 정의에 `check()` 추가. 예:

```ts
import { check, sqliteTable, text, integer, index } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';

export const documents = sqliteTable('documents', {
  // ... 기존 컬럼 ...
  status: text('status').notNull().default('uploaded'),
}, (t) => ({
  statusCheck: check('documents_status_check',
    sql`${t.status} IN ('uploaded','parsing','parsed','failed')`),
  // ... 기존 인덱스 ...
}));

export const document_blocks = sqliteTable('document_blocks', {
  // ...
  block_type: text('block_type').notNull(),
}, (t) => ({
  blockTypeCheck: check('document_blocks_block_type_check',
    sql`${t.block_type} IN ('text','heading','table','figure','equation','list','code','caption','other')`),
  // ... 기존 인덱스 ...
}));

export const parse_jobs = sqliteTable('parse_jobs', {
  // ... 기존 컬럼 ...
  status: text('status').notNull().default('queued'),
  backend: text('backend'),  // 추가
}, (t) => ({
  statusCheck: check('parse_jobs_status_check',
    sql`${t.status} IN ('queued','processing','succeeded','failed','canceled')`),
  backendCheck: check('parse_jobs_backend_check',
    sql`${t.backend} IS NULL OR ${t.backend} IN ('marker','docling')`),
  // ... 기존 인덱스 ...
}));
```

- `drizzle-kit generate`가 이 check를 SQL로 포함하는지 확인(0.28+ 지원). 포함되지 않으면 **수동 SQL**로 보완(M1 R2 방식)하되 schema.ts는 소스로 기록

### B. `parse_jobs.backend` 컬럼 추가

- 마이그레이션: `ALTER TABLE parse_jobs ADD COLUMN backend TEXT CHECK (backend IS NULL OR backend IN ('marker','docling'))`
- 기존 row는 `NULL`. 성공한 잡의 backend는 **Task 05에서 worker가 기록**

### C. `document_chunks` 테이블

```ts
export const document_chunks = sqliteTable('document_chunks', {
  id: text('id').primaryKey(),
  document_id: text('document_id').notNull().references(() => documents.id, { onDelete: 'cascade' }),
  chunk_index: integer('chunk_index').notNull(),          // 0-based, 문서 내 순서
  section_path: text('section_path').notNull(),           // "h1 > h2 > ..." (파이프·블릿 구분 피하고 ` > ` 고정)
  md_offset_start: integer('md_offset_start').notNull(),
  md_offset_end: integer('md_offset_end').notNull(),
  page_start: integer('page_start').notNull(),
  page_end: integer('page_end').notNull(),
  text: text('text').notNull(),                            // 원문 청크
  token_count: integer('token_count').notNull(),          // kiwipiepy 기준 형태소 수
  block_ids_json: text('block_ids_json').notNull(),        // JSON array of block IDs
  created_at: integer('created_at').notNull(),
}, (t) => ({
  byDocIdx: index('document_chunks_doc_idx').on(t.document_id, t.chunk_index),
  byDocPage: index('document_chunks_doc_page').on(t.document_id, t.page_start),
}));
```

- `chunks_vec`·`chunks_fts`는 Task 02에서 virtual table로 별도 마이그레이션. 본 Task에선 **일반 테이블만**

### D. `embed_jobs` 테이블

`parse_jobs` 구조를 복제하되 backend 없음:

```ts
export const embed_jobs = sqliteTable('embed_jobs', {
  id: text('id').primaryKey(),
  document_id: text('document_id').notNull().references(() => documents.id, { onDelete: 'cascade' }),
  status: text('status').notNull().default('queued'),
  attempts: integer('attempts').notNull().default(0),
  last_error: text('last_error'),
  started_at: integer('started_at'),
  finished_at: integer('finished_at'),
  created_at: integer('created_at').notNull(),
}, (t) => ({
  byStatus: index('embed_jobs_status_idx').on(t.status, t.created_at),
  byDoc: index('embed_jobs_doc_idx').on(t.document_id),
  statusCheck: check('embed_jobs_status_check',
    sql`${t.status} IN ('queued','processing','succeeded','failed','canceled')`),
}));
```

### E. `documents.status` 전이 확장 (주석만)

```
uploaded → parsing → parsed → embedding → embedded
                 → failed       → embed_failed
failed → queued (수동 재파싱)
embedded → embedding (재임베딩)
```

**결정**: M2에서 `documents.status` enum에 값을 추가하면 기존 CHECK 제약을 깨뜨리므로 **추가하지 않고** 별도 `embed_jobs.status`로 관찰. 프론트는 `documents.status === 'parsed'` AND `embed_jobs.latest.status === 'succeeded'`를 "완전 준비"로 간주. 주석으로 명시.

### F. M1 권고 2: 라우트 파싱 테스트

`apps/web/src/__tests__/documents.$id-route.spec.tsx`:

```tsx
import { describe, it, expect } from 'vitest';
import { documentViewRoute } from '../router'; // validateSearch 접근

describe('documents.$id validateSearch', () => {
  it('parses "2" to 2', () => {
    const parsed = documentViewRoute.options.validateSearch!({ page: '2' });
    expect(parsed.page).toBe(2);
  });
  it('falls back to 1 on invalid', () => {
    const parsed = documentViewRoute.options.validateSearch!({ page: 'abc' });
    expect(parsed.page).toBe(1);
  });
});
```

`validateSearch`가 노출되지 않으면 `router` 파일에서 named export 추가(1줄). 라우터 구조상 불가능하면 **import path는 route 선언 파일로 조정**하고 테스트 주체는 `validateSearch` 함수 자체.

### G. 마이그레이션 생성·적용

```bash
pnpm --filter @tunareader/db db:generate
pnpm --filter @tunareader/db db:migrate
```

- **Task 02의 가상 테이블 SQL**은 별도 마이그레이션으로 들어감. 본 Task의 SQL과 순서 충돌 없도록 이름에 `m2_schema` 포함

## Dependencies

- **선행 Task**: 없음
- **npm 패키지**: 기존 (drizzle-orm, drizzle-kit, better-sqlite3)
- **시스템**: sqlite3 CLI (검증용)

## Verification

```bash
# 1) 타입 체크
pnpm --filter @tunareader/db typecheck
pnpm --filter @tunareader/web typecheck

# 2) 마이그레이션 생성
pnpm --filter @tunareader/db db:generate
ls packages/db/migrations/*.sql | wc -l
# 기대: 기존 파일 수 + 1

# 3) 마이그레이션 적용
pnpm --filter @tunareader/db db:migrate

# 4) 신규 테이블·컬럼 확인
sqlite3 data/tunareader.db ".schema document_chunks" | grep -c 'CREATE TABLE'
# 기대: 1
sqlite3 data/tunareader.db ".schema embed_jobs" | grep -c 'CREATE TABLE'
# 기대: 1
sqlite3 data/tunareader.db "PRAGMA table_info(parse_jobs);" | grep -c backend
# 기대: 1

# 5) CHECK 제약 문법 확인 (마이그레이션 SQL 자체에 CHECK 포함)
grep -iE "CHECK\s*\(" packages/db/migrations/*.sql | wc -l
# 기대: 5 이상 (documents.status, blocks.block_type, parse_jobs.status, parse_jobs.backend, embed_jobs.status)

# 6) 서버 기존 테스트가 깨지지 않음 (마이그레이션이 인메모리 DB에서 정상)
pnpm --filter @tunareader/server test
# 기대: M1 기준 32 tests passed 그대로 + 새 테스트 없음

# 7) 웹 라우트 테스트
pnpm --filter @tunareader/web test
# 기대: M1 기준 + documents.$id-route.spec 2건 추가 passed

# 8) 인덱스 존재
sqlite3 data/tunareader.db "SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'document_chunks%' OR name LIKE 'embed_jobs%';" | wc -l
# 기대: 4 이상
```

## Risks

- **drizzle-kit `check()` SQL 생성 미지원 버전**: 0.28 미만에서는 `check()`가 무시될 수 있음. generate된 SQL을 확인하고 미포함 시 수동 ALTER 마이그레이션으로 보완. 이 경우 schema.ts의 check는 "타입 안정성·의도 명시"용으로 남겨 둠
- **기존 DB에 ALTER TABLE 충돌**: `parse_jobs.backend` 추가는 ALTER. 기존 row는 NULL. 프로덕션 DB에도 무해하나 backup 권고
- **`documents.status` 확장 대신 embed_jobs 분리**: 프론트가 "완전 준비" 판정을 위해 **두 소스**를 조합해야 함 → Task 06/07에서 API가 이 조합 결과를 `{ready: true|false}`로 넘기는 게 깔끔. 본 Task는 스키마까지만
- **라우트 테스트의 `validateSearch` 접근**: TanStack Router의 route 객체 구조가 버전 따라 다름. 접근 실패 시 route 정의 자체를 별도 함수로 factoring하여 테스트 대상으로 삼음(1회 리팩터 허용)
- **기존 migration 번호 충돌**: drizzle-kit은 자동 증분. 로컬 DB 상태가 제각각이면 순서 재생성 불필요(증분만)

## Scope boundary

이 Task에서 **수정 금지**:
- `apps/server/src/jobs/**`, `parsing/**`, `documents/**`, `auth/**` — Task 03·04·05가 다룸 (스키마 export만 제공)
- `sidecar/py/**` (Task 03)
- `apps/web/src/routes/documents.$id.tsx` — M1 구현 유지, 본 Task는 테스트만
- `packages/db/src/client.ts`, `migrate.ts` — Task 02가 sqlite-vec 로드 추가
- `scripts/**`, `INSTALL.md`

이 Task가 건드리는 영역: `packages/db/src/schema.ts`(check 승격 + 컬럼/테이블 추가), `packages/db/src/index.ts`(export), `packages/db/migrations/NNNN_m2_schema.sql`(generate), `apps/web/src/__tests__/documents.$id-route.spec.tsx`(신규 테스트).
