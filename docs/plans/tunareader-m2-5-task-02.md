---
plan: tunareader-m2-5
task: 02
title: 서버 — SHA-256 기반 중복 감지
depends_on: []
parallel_group: A
---

# Task 02 — 서버: SHA-256 기반 중복 감지

## Changed files

**수정**:
- `apps/server/src/documents/service.ts` — `createDocument` 흐름에 sha256 사전 검색 + `findDocumentBySha256(userId, sha256)` 신규 함수
- `apps/server/src/documents/routes.ts` — `POST /` 핸들러의 에러 케이스에 `DuplicateError` 409 분기 추가
- `apps/server/src/documents/__tests__/upload.spec.ts` — 중복 감지 테스트 2건 추가
- `packages/shared/src/documents.ts` — `DuplicateResponse` zod 스키마 export

## Change description

### 1. `findDocumentBySha256` (service.ts)

```ts
export interface ExistingDocumentInfo {
  id: string;
  originalFilename: string;
  createdAt: number;
}

export function findDocumentBySha256(userId: string, sha256: string): ExistingDocumentInfo | null {
  const row = db
    .select({
      id: documents.id,
      originalFilename: documents.original_filename,
      createdAt: documents.created_at,
    })
    .from(documents)
    .where(and(eq(documents.user_id, userId), eq(documents.sha256, sha256)))
    .get();
  return row ?? null;
}
```

### 2. `createDocument` 흐름 수정 (service.ts)

현재 흐름 (가정):
1. `storage.saveUploadedFile(userId, source)` → `{ docId, sha256, storedPath, byteSize }` 반환
2. `db.insert(documents)...`

중복 감지를 위해 **(1)과 (2) 사이**에 사전 검색 + 중복 시 tmp 파일 롤백:

```ts
export class DocumentDuplicateError extends Error {
  constructor(public existing: ExistingDocumentInfo) {
    super('duplicate');
  }
}

export async function createDocument(userId: string, source: NodeJS.ReadableStream, originalFilename: string): Promise<Document> {
  // 1) tmp 저장 + sha256 계산 (storage.saveUploadedFile 내부)
  const meta = await storage.saveUploadedFile(userId, source);

  // 2) 중복 사전 감지
  const existing = findDocumentBySha256(userId, meta.sha256);
  if (existing) {
    // tmp 저장된 최종 경로를 삭제 (재업로드 거절)
    await storage.removeStoredFile(meta.storedPath).catch((err) =>
      logger.warn({ err, storedPath: meta.storedPath }, 'failed to cleanup duplicate upload file')
    );
    // 빈 디렉토리도 정리
    await storage.removeDocumentDirIfEmpty(userId, meta.docId).catch(() => {});
    throw new DocumentDuplicateError(existing);
  }

  // 3) 기존 insert
  return db.transaction(() => {
    const doc = db.insert(documents).values({ /* ... */ }).returning().get();
    enqueueParseJob(db, { documentId: doc.id });
    return doc;
  });
}
```

**주의**: 현재 `saveUploadedFile`이 **이미 최종 경로(`pdfs/{userId}/{docId}/original.pdf`)로 저장**한다. 중복인 걸 나중에 알게 되므로 그 파일을 삭제해야 한다. `removeStoredFile(path)` 헬퍼를 storage.ts에 신규 추가(`fs.unlink` + path traversal 가드) — **Task 01의 `removeDocumentDir`와 유사하지만 단일 파일**.

대안: `saveUploadedFile`이 tmp 경로에 저장 후 service 레이어에서 rename하도록 리팩터 → 중복 감지를 rename 전에 수행. 본 Task는 **범위 최소화를 위해 cleanup 방식** 선택.

storage.ts 추가:
```ts
export async function removeStoredFile(absolutePath: string): Promise<void> {
  const dataRoot = resolve(env.DATA_DIR);
  const resolved = resolve(absolutePath);
  if (!resolved.startsWith(dataRoot + '/')) throw new Error(`path traversal: ${resolved}`);
  await unlink(resolved);
}

export async function removeDocumentDirIfEmpty(userId: string, docId: string): Promise<void> {
  const dir = resolve(join(env.DATA_DIR, 'pdfs', userId, docId));
  const dataRoot = resolve(env.DATA_DIR);
  if (!dir.startsWith(dataRoot + '/')) return;
  try {
    const entries = await readdir(dir);
    if (entries.length === 0) await rmdir(dir);
  } catch (err) {
    // ENOENT 등 무시
  }
}
```

### 3. 라우트 에러 매핑 (routes.ts)

기존 `POST /`의 catch 블록 확장:

```ts
} catch (err) {
  if (err instanceof DocumentDuplicateError) {
    return c.json(
      {
        error: 'duplicate',
        existing: {
          id: err.existing.id,
          originalFilename: err.existing.originalFilename,
          createdAt: err.existing.createdAt,
        },
      },
      409
    );
  }
  if (err instanceof DocumentStorageError) {
    if (err.code === 'TOO_LARGE') return c.json({ error: 'file_too_large' }, 413);
    if (err.code === 'INVALID_PDF') return c.json({ error: 'invalid_pdf' }, 400);
  }
  logger.error({ err }, 'document upload failed');
  return c.json({ error: 'upload_failed' }, 500);
}
```

### 4. shared 스키마 (`packages/shared/src/documents.ts`)

```ts
export const DuplicateResponse = z.object({
  error: z.literal('duplicate'),
  existing: z.object({
    id: z.string(),
    originalFilename: z.string(),
    createdAt: z.number().int(),
  }),
});
```

### 5. 테스트 (`upload.spec.ts`에 2건 추가)

기존 4건(업로드 성공, MIME 거절, size 거절, path traversal 등) 유지하고:

5. **동일 sha256 업로드 거절 (409 duplicate)**
   - 문서 1회 업로드(성공 201) → 동일 파일 재업로드 → 409 + response body에 `error: 'duplicate'`, `existing.id === 첫 번째 id`
   - 두 번째 업로드의 tmp/최종 파일이 DB에 기록되지 않았는지 검증: `SELECT COUNT(*) FROM documents WHERE sha256=?`가 1(여전히 기존 1건만)
6. **다른 유저가 동일 파일 업로드 — 허용**
   - userA가 업로드 → userB로 동일 파일 업로드 → 201 (문서 별도 row 생성)
   - `SELECT COUNT(*) FROM documents WHERE sha256=?`가 2

cleanup 검증(옵션): 2번 시도 직후 파일시스템을 확인하여 **2번째 유저의 파일은 있고, 중복 거절된 tmp 파일은 없음** 확인. 단 테스트 환경이 real FS일 때만. in-memory SQLite + tmp 디렉토리 패턴이면 체크 가능.

## Dependencies

- **선행 Task**: 없음 (Task 01과 병렬)
- **npm 패키지**: 신규 없음
- **storage.ts의 sha256 계산**: 기존 M0 Task 05에서 구현됨(upload 흐름 중 `createHash('sha256')` 사용). 본 Task는 그 값 재활용

## Verification

```bash
# 1) 타입 체크
pnpm --filter @tunareader/server typecheck
pnpm --filter @tunareader/shared typecheck

# 2) 테스트
pnpm --filter @tunareader/server test
# 기대: upload.spec 기존 + 신규 2건 모두 passed

# 3) 수동 E2E
# Manual: 서버·사이드카·웹 기동 + 로그인

# 3-1) 샘플 PDF 업로드 2회 — 두 번째는 거절
curl -s -b cookie.txt -F "file=@/tmp/sample.pdf" http://localhost:3001/api/documents -w "\nstatus=%{http_code}\n"
# 기대: 201 + {id: ...}
curl -s -b cookie.txt -F "file=@/tmp/sample.pdf" http://localhost:3001/api/documents -w "\nstatus=%{http_code}\n"
# 기대: 409 + {"error":"duplicate","existing":{"id":"...","originalFilename":"sample.pdf","createdAt":...}}

# 3-2) 응답 구조
curl -s -b cookie.txt -F "file=@/tmp/sample.pdf" http://localhost:3001/api/documents | jq '{error, existingId: .existing.id}'
# 기대: error=duplicate + existingId가 첫 업로드의 id

# 3-3) 디스크에 중복 파일 생성되지 않음
find /Users/d9ng/privateProject/tunaReader/data/pdfs -name original.pdf | wc -l
# 기대: 1 (sha256 기준 하나만)

# 3-4) 다른 유저로 업로드 — 허용
# Manual: 관리자 CLI로 다른 유저 초대코드 발급 + 해당 유저 쿠키로 시도 → 201 확인
```

## Risks

- **SHA-256 충돌**: 암호학적으로 무시 가능. 실무 영향 없음
- **Race condition**: 두 요청이 거의 동시에 들어와 각자 findBySha256 시점엔 둘 다 null → 둘 다 INSERT 시도 → 둘 다 성공. 원자성 확보 위해 **`(user_id, sha256)` UNIQUE 인덱스**를 추가하는 옵션 있지만 M0 스키마 변경이 필요. 본 Task는 **pre-check + 자연 경합 허용**으로 단순화. 실무상 한 사용자가 같은 파일을 밀리초 단위로 두 번 업로드하는 시나리오는 드묾
- **기존 파일 cleanup 실패**: rm 실패 시 orphan. 로그 남기고 무시. 주기적 FS 일관성 배치는 M3 이후
- **`saveUploadedFile` 경로 가정**: 현 구현이 최종 경로에 바로 저장. 중복 시 **이미 저장된 상태**라 cleanup 필요. 이 패턴 자체가 리팩터 대상이지만 본 Task 범위 밖
- **Empty 디렉토리**: 중복 cleanup 후 상위 `pdfs/{userId}/{docId}/` 디렉토리가 비게 됨. `removeDocumentDirIfEmpty`로 정리하되 ENOENT 허용
- **tmp 파일 위치**: 만약 `saveUploadedFile`이 `data/tmp/` 중간 경로를 사용하면 그것도 정리해야 함. storage.ts 현재 구현 확인 필요

## Scope boundary

이 Task에서 **수정 금지**:
- `packages/db/src/schema.ts` — UNIQUE 제약 추가 금지(별도 마이그레이션 이슈)
- `apps/server/src/auth/**`, `jobs/**`, `parsing/**`, `search/**`, `selections/**`
- `apps/web/**` (Task 03)
- `sidecar/py/**`
- `apps/server/src/documents/routes.ts`의 **기존 GET/GET:id/original/GET 목록** 핸들러 — POST 핸들러의 catch 블록 확장만
- `apps/server/src/documents/service.ts`의 `getDocument`, `listDocuments` — 본 Task에서 수정 금지. `createDocument`의 중복 감지 한 블록 + `findDocumentBySha256` 함수만 추가
- `apps/server/src/documents/storage.ts`의 기존 `saveUploadedFile`, `getReadStream`, `DocumentStorageError` — 그대로 유지. `removeStoredFile`, `removeDocumentDirIfEmpty` 두 함수만 신규 추가

이 Task가 건드리는 영역: `documents/service.ts`(함수 추가 + createDocument 내부 사전 검색), `documents/routes.ts`(catch 분기 1개), `documents/storage.ts`(cleanup helper 2개), `packages/shared/src/documents.ts`(스키마 추가), `documents/__tests__/upload.spec.ts`(2건 추가).
