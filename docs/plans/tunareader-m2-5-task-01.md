---
plan: tunareader-m2-5
task: 01
title: 서버 — DELETE 엔드포인트 + 전체 정리
depends_on: []
parallel_group: A
---

# Task 01 — 서버: DELETE 엔드포인트 + 전체 정리

## Changed files

**수정**:
- `apps/server/src/documents/routes.ts` — `DELETE /:id` 핸들러 추가 (기존 `documentsRoutes.get('/:id/original', ...)` 아래쪽)
- `apps/server/src/documents/service.ts` — `deleteDocument(userId, docId)` 함수 추가
- `apps/server/src/documents/storage.ts` — `removeDocumentDir(userId, docId)` 함수 추가(또는 service에서 직접 fs 호출)
- `apps/server/src/jobs/queue.ts` — `cancelParseJobsForDocument(db, docId)` 함수 추가(processing/queued 잡을 canceled로 전이)
- `apps/server/src/jobs/embed-queue.ts` — `cancelEmbedJobsForDocument(db, docId)` 동일 패턴

**새 파일**:
- `apps/server/src/documents/__tests__/delete.spec.ts` — 4건 이상 테스트

## Change description

### 1. `deleteDocument` 서비스 흐름 (service.ts)

```ts
export function deleteDocument(userId: string, docId: string): { deleted: boolean } {
  const doc = getDocument(userId, docId);
  if (!doc) return { deleted: false };  // 소유자 아님 or 없음 → 404

  // 1) 진행 중 잡 canceled로 전이 (워커가 다음 tick에 정리)
  cancelParseJobsForDocument(db, docId);
  cancelEmbedJobsForDocument(db, docId);

  // 2) 가상 테이블 orphan 정리 (vec → fts 순, DB에서 chunks 조회하여 id 배열로 삭제)
  const chunkIds = db
    .select({ id: document_chunks.id })
    .from(document_chunks)
    .where(eq(document_chunks.document_id, docId))
    .all()
    .map((r) => r.id);
  if (chunkIds.length > 0) {
    deleteVectorsByChunkIds(db, chunkIds);
    deleteFtsByChunkIds(db, chunkIds);
  }

  // 3) DB 삭제 (FK CASCADE로 parse_jobs·document_blocks·user_selections·embed_jobs·document_chunks 자동 삭제)
  db.delete(documents).where(and(eq(documents.id, docId), eq(documents.user_id, userId))).run();

  // 4) FS 디렉토리 삭제 (실패해도 로그만)
  try {
    removeDocumentDir(userId, docId);
  } catch (err) {
    logger.warn({ err, userId, docId }, 'failed to remove document directory');
  }

  return { deleted: true };
}
```

### 2. `cancelParseJobsForDocument` / `cancelEmbedJobsForDocument`

```ts
// apps/server/src/jobs/queue.ts
export function cancelParseJobsForDocument(db: DB, documentId: string): number {
  const result = db
    .update(parse_jobs)
    .set({ status: 'canceled', finished_at: Date.now() })
    .where(and(eq(parse_jobs.document_id, documentId), inArray(parse_jobs.status, ['queued', 'processing'])))
    .run();
  return result.changes;
}
```

embed-queue.ts도 동일 패턴. processing 상태라도 DB 레벨에선 canceled로 찍고, 워커는 다음 tick에서 이미 삭제된 document id를 claim할 수 없음(CASCADE로 row 없음 → 자연 실패).

### 3. `removeDocumentDir` (storage.ts)

```ts
import { rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { env } from '../env.js';

export async function removeDocumentDir(userId: string, docId: string): Promise<void> {
  const targetDir = resolve(join(env.DATA_DIR, 'pdfs', userId, docId));
  const dataRoot = resolve(env.DATA_DIR);
  // Path traversal 방어: 반드시 DATA_DIR 하위여야 함
  if (!targetDir.startsWith(dataRoot + '/') && targetDir !== dataRoot) {
    throw new Error(`path traversal: ${targetDir}`);
  }
  await rm(targetDir, { recursive: true, force: true });
}
```

### 4. 라우트 (routes.ts)

```ts
documentsRoutes.delete('/:id', async (c) => {
  const user = c.get('user' as never) as { id: string };
  const id = c.req.param('id');
  const result = deleteDocument(user.id, id);
  if (!result.deleted) return c.json({ error: 'not_found' }, 404);
  return c.body(null, 204);
});
```

### 5. 테스트 — `delete.spec.ts` (4건)

모든 테스트는 in-memory SQLite + 마이그레이션 헬퍼 사용(기존 패턴).

1. **성공 케이스 + CASCADE 검증**
   - 문서 생성 → parse_job, document_block, user_selection 1건씩 insert → `deleteDocument(userId, docId)` 호출
   - 검증: `SELECT COUNT(*)` 확인 — documents, parse_jobs, document_blocks, user_selections, embed_jobs, document_chunks 모두 0
2. **가상 테이블 정리**
   - document_chunk + 대응 chunks_vec·chunks_fts insert → delete 후 `COUNT(chunks_vec)` `COUNT(chunks_fts)` 모두 0
3. **다른 유저 문서 삭제 시도**
   - userA 문서를 userB로 삭제 → returns `{ deleted: false }` → routes 레이어에서 404
4. **존재하지 않는 docId**
   - 임의 docId로 delete → `{ deleted: false }` → 404
5. **FS 실패 허용** (옵션)
   - `removeDocumentDir` mock하여 에러 throw → DB는 정상 삭제, logger.warn 호출 확인

`user_selections` 테이블의 `block_id`가 ON DELETE SET NULL이라 block 삭제 시 하이라이트는 해당 청크로 끊기지만, document 삭제 자체는 CASCADE로 하이라이트까지 함께 삭제됨.

## Dependencies

- **선행 Task**: 없음 (M2까지의 인프라 재사용)
- **npm 패키지**: 신규 없음
- **import 추가**: `apps/server/src/documents/service.ts`에 `deleteVectorsByChunkIds`, `deleteFtsByChunkIds` (from `@tunareader/db`)

## Verification

```bash
# 1) 타입 체크
pnpm --filter @tunareader/server typecheck

# 2) 테스트
pnpm --filter @tunareader/server test
# 기대: delete.spec (4+) passed + 기존 49 tests 유지

# 3) 수동 E2E (서버 기동 + 로그인 쿠키 필요)
DOC=$(curl -s -b cookie.txt http://localhost:3001/api/documents | jq -r '.items[0].id')
USER_DIR=$(sqlite3 /Users/d9ng/privateProject/tunaReader/data/tunareader.db "SELECT user_id FROM documents WHERE id='$DOC'")

# 3-1) 삭제 전 상태
ls /Users/d9ng/privateProject/tunaReader/data/pdfs/$USER_DIR/$DOC 2>&1 | head -5
sqlite3 /Users/d9ng/privateProject/tunaReader/data/tunareader.db "SELECT COUNT(*) FROM document_chunks WHERE document_id='$DOC';"

# 3-2) DELETE 호출
curl -s -o /dev/null -w "status=%{http_code}\n" -X DELETE -b cookie.txt "http://localhost:3001/api/documents/$DOC"
# 기대: status=204

# 3-3) 삭제 후 상태
sqlite3 /Users/d9ng/privateProject/tunaReader/data/tunareader.db "SELECT COUNT(*) FROM documents WHERE id='$DOC';"  # 0
sqlite3 /Users/d9ng/privateProject/tunaReader/data/tunareader.db "SELECT COUNT(*) FROM parse_jobs WHERE document_id='$DOC';"  # 0
sqlite3 /Users/d9ng/privateProject/tunaReader/data/tunareader.db "SELECT COUNT(*) FROM document_chunks WHERE document_id='$DOC';"  # 0
test ! -d /Users/d9ng/privateProject/tunaReader/data/pdfs/$USER_DIR/$DOC && echo "dir removed"

# 3-4) 다른 유저 문서 삭제 시도
OTHER_DOC=$(sqlite3 /Users/d9ng/privateProject/tunaReader/data/tunareader.db "SELECT id FROM documents WHERE user_id != '$USER_DIR' LIMIT 1")
curl -s -o /dev/null -w "status=%{http_code}\n" -X DELETE -b cookie.txt "http://localhost:3001/api/documents/$OTHER_DOC"
# 기대: status=404

# 3-5) 존재하지 않는 id
curl -s -o /dev/null -w "status=%{http_code}\n" -X DELETE -b cookie.txt "http://localhost:3001/api/documents/nonexistent"
# 기대: status=404
```

## Risks

- **진행 중 파싱/임베딩 잡 race**: 워커가 `claimNextJob()` 직후 document row를 조회하기 전에 delete가 들어오면 → `selectDocument`가 null을 반환하고 worker가 에러 throw → markFailed. CASCADE로 parse_jobs가 이미 사라졌으므로 markFailed 대상 row가 없어 SQL error 가능. **방어**: worker의 catch 블록에서 `no row` 에러를 debug 수준으로 swallow 또는 delete 전에 canceled로 먼저 전이(본 task에서 처리). 실질적으로 두 단계 쿼리라 race 창은 수 ms 수준이며 사용자 영향 거의 없음
- **FS 삭제 실패 시 orphan**: network/권한 문제로 rm 실패. 로그 남기고 DB는 정상 진행. 주기적 orphan 클린업 배치는 M3 이후
- **chunk_ids 대량 조회**: 수천 chunk 문서는 `SELECT id` 한 번에 메모리 로드. 문제 없음(수만 단위도 수십 KB)
- **Path traversal 방어**: userId·docId는 서버가 nanoid로 발급하므로 안전. 그래도 resolve + startsWith 가드는 유지
- **soft delete 요구 변경 시**: 현 설계는 hard delete 기반. soft delete 전환 시 스키마 변경(`deleted_at` 컬럼) + 모든 SELECT에 `WHERE deleted_at IS NULL` 필터 추가 필요 — 큰 변경. M2.5 범위 밖
- **sqlite-vec/FTS5 수동 삭제 누락**: `deleteVectorsByChunkIds` 미호출 시 orphan 남음. 테스트 케이스 2번이 보장
- **`cancelParseJobsForDocument`의 finished_at 갱신**: processing 중 잡은 워커가 `finished_at`를 별도로 찍으므로 여기서 덮어쓰는 게 일관성 있음. 확인 필요

## Scope boundary

이 Task에서 **수정 금지**:
- `packages/db/**` (스키마, vec.ts, fts.ts) — helper 사용만
- `sidecar/py/**`
- `apps/web/**` (Task 03)
- `apps/server/src/auth/**`, `apps/server/src/parsing/**`, `apps/server/src/search/**`, `apps/server/src/selections/**` — 직접 건드리지 않음
- `apps/server/src/documents/service.ts`의 **기존 함수**(createDocument, getDocument, listDocuments)의 시그니처·로직 — deleteDocument만 신규 추가
- `apps/server/src/documents/routes.ts`의 기존 핸들러 — DELETE 신규 추가만
- `apps/server/src/jobs/worker.ts` — 본 Task에서 변경 금지(worker race는 그대로 두고 delete 전 cancel로 회피)

이 Task가 건드리는 영역: `documents/{service.ts, routes.ts, storage.ts}`에 함수 추가, `jobs/queue.ts`·`embed-queue.ts`에 cancel 함수 추가, `documents/__tests__/delete.spec.ts` 신규.
