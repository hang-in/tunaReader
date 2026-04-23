---
plan: tunareader-m0-bootstrap
task: 05
title: PDF 업로드 + 로컬 FS 저장 + 목록
depends_on: [03, 04]
parallel_group: D
---

# Task 05 — PDF 업로드 + 로컬 FS 저장 + 목록

## Changed files

서버 (모두 **새 파일** 또는 기존 파일 수정):
- `apps/server/src/documents/routes.ts` — 새 파일. `POST /api/documents`, `GET /api/documents`, `GET /api/documents/:id`, `GET /api/documents/:id/original`
- `apps/server/src/documents/service.ts` — 새 파일. 저장·조회 로직, 트랜잭션 경계
- `apps/server/src/documents/storage.ts` — 새 파일. 로컬 FS 경로 계산, 파일 쓰기, 해시 스트리밍
- `apps/server/src/documents/__tests__/upload.spec.ts` — 새 파일. vitest 1건 이상
- `apps/server/src/app.ts` — 기존 파일. `app.route('/api/documents', documentsRoutes)` 한 줄 추가
- `apps/server/package.json` — 기존 파일. deps 추가: `nanoid` (이미 있으면 skip)

프론트 (모두 **새 파일** 또는 기존 파일 수정):
- `apps/web/src/lib/api-documents.ts` — 새 파일. `uploadDocument(file)`, `listDocuments()`, 타입 정의
- `apps/web/src/hooks/use-documents.ts` — 새 파일. TanStack Query 훅
- `apps/web/src/components/upload-dropzone.tsx` — 새 파일. 드래그앤드롭 + 진행률
- `apps/web/src/components/document-list.tsx` — 새 파일. 목록 UI
- `apps/web/src/routes/index.tsx` — 기존 파일(Task 04). 업로드·목록 섹션 추가
- `apps/web/package.json` — deps 추가: `react-dropzone@^14`

공유:
- `packages/shared/src/documents.ts` — 새 파일. zod 스키마 (`DocumentSchema`, `DocumentListResponse`) + 상수 (`MAX_UPLOAD_BYTES = 50 * 1024 * 1024`, `ALLOWED_MIME = ['application/pdf']`)
- `packages/shared/src/index.ts` — export 추가

## Change description

### 서버 엔드포인트

**`POST /api/documents`** (requireAuth)
- Content-Type: `multipart/form-data`, 필드 이름 `file`
- 스트리밍 파싱: `request.formData()` 대신 Hono의 `c.req.formData()` 사용 가능하나 메모리 버퍼링 → **50MB 상한이면 허용**. 단 구현 시 `@tunareader/shared`의 `MAX_UPLOAD_BYTES` 초과 여부를 **Content-Length 헤더로 먼저 거절**(413)
- 파일 수신:
  1. 임시 경로 `data/tmp/{userId}/{uuid}.pdf`에 스트리밍 저장하며 동시에 SHA-256 해시 계산
  2. MIME 검증: 매직넘버 `%PDF-`(25 50 44 46 2D) 첫 5바이트 확인. `form.file.type`에만 의존하지 않음(쉽게 위조됨)
  3. byteSize < MAX_UPLOAD_BYTES 재확인
- 확정 경로로 rename: `data/pdfs/{userId}/{docId}/original.pdf` (`docId = nanoid(21)`)
- `documents` row 생성
- **DB INSERT와 파일 rename은 다음 순서로**: (a) tmp 파일 저장 완료 → (b) 최종 디렉토리 생성 → (c) rename → (d) DB INSERT. rename 실패 시 tmp 삭제, DB 미기록. DB INSERT 실패 시 rename한 파일 삭제 (cleanup)
- 응답: 201 + `{ id, originalFilename, byteSize, sha256, createdAt }`
- 실패: 400(MIME), 401, 413(size), 500

**`GET /api/documents`** (requireAuth)
- 쿼리: `limit` (default 50, max 200), `cursor`(`created_at` 기준, base64 encode된 `{createdAt, id}`)
- 응답: `{ items: Document[], nextCursor?: string }`
- 정렬: `created_at DESC, id DESC`

**`GET /api/documents/:id`** (requireAuth)
- 해당 id 조회. `user_id !== session.user.id`면 404 (403 대신 404로 존재 노출 방지)
- 응답: 단일 Document JSON

**`GET /api/documents/:id/original`** (requireAuth)
- 권한 확인 후 `stored_path`에서 파일 스트리밍. `Content-Type: application/pdf`, `Content-Disposition: inline; filename*=UTF-8''...`
- range 요청(`Range: bytes=...`) 지원은 M0에서 **생략 가능**. 기본 전체 스트림

### 스토리지 모듈 (`storage.ts`)

```ts
export function computeDocPath(userId: string, docId: string): string {
  return path.join(env.DATA_DIR, 'pdfs', userId, docId, 'original.pdf');
}
export async function saveUploadedFile(userId: string, source: NodeJS.ReadableStream): Promise<{ docId: string; byteSize: number; sha256: string; storedPath: string }> {
  // 1) tmp path에 write stream
  // 2) pipe + createHash('sha256')로 해시
  // 3) 사이즈 검사
  // 4) rename
  // 5) 실패 시 cleanup (try/catch/finally)
}
```

에러는 throw — silent catch 금지. fs 에러는 `DocumentStorageError`로 감싸서 상위에서 HTTP 매핑.

### 트랜잭션

`service.ts::createDocument(userId, fileMeta)`:
```ts
return db.transaction(() => {
  const doc = db.insert(documents).values({...}).returning().get();
  return doc;
});
```
실패 시 자동 롤백. 파일 삭제는 트랜잭션 **외부**에서 (rename 후 INSERT 실패 시) `fs.unlink` 호출.

### 프론트 UI (대시보드 `/`)

```
+-------------------------------+
| tunaReader                    |
+-------------------------------+
| [ 업로드 영역 (드래그 또는 클릭) ]
+-------------------------------+
| 내 문서                       |
|  ▫ foo.pdf   12.4 MB   4분 전 |
|  ▫ bar.pdf    3.1 MB   어제   |
+-------------------------------+
```

- `UploadDropzone`: `react-dropzone`으로 drag+click, `accept: { 'application/pdf': ['.pdf'] }`, 단일 파일. 업로드 중 진행률 표시(`fetch`로는 진행률 제공 어려움 → **XHR** 또는 `fetch` + `ReadableStream` + `TransformStream`. 단순히 "업로드 중..." 스피너로 대체하는 것도 허용)
- 결론: **M0는 진행률 스피너만**. XHR 도입은 M1 이후
- 업로드 성공 시 `queryClient.invalidateQueries({ queryKey: ['documents'] })` + 성공 토스트
- 실패 시 에러 토스트 (`413` → "파일이 너무 큽니다", `400` → "PDF만 업로드 가능합니다")
- `DocumentList`: `useQuery(['documents'])` → `<Card>` 리스트. 파일명 · 크기(human readable) · 상대시간. 클릭 시 원본 다운로드 링크(새 탭) — M0 기준 뷰어 없음
- 빈 상태: "아직 업로드된 문서가 없습니다"

### API 클라이언트

```ts
export async function uploadDocument(file: File): Promise<Document> {
  const fd = new FormData();
  fd.append('file', file);
  const res = await fetch('/api/documents', { method: 'POST', body: fd, credentials: 'include' });
  if (!res.ok) throw await normalizeError(res);
  return res.json();
}
```

## Dependencies

- **선행 Task**: Task 03(인증, `requireAuth`), Task 04(웹 골격, `use-me`, 라우트)
- **npm 패키지**: `react-dropzone@^14`
- **선행 상태**: Task 02/03 서버 기동 + Task 04 dev 서버 기동하여 수동 E2E 가능

## Verification

```bash
# 1) 타입 체크
pnpm --filter @tunareader/server typecheck
pnpm --filter @tunareader/web typecheck

# 2) 서버 테스트
pnpm --filter @tunareader/server test
# 기대: upload.spec 포함 passed

# 3) 웹 빌드
pnpm --filter @tunareader/web build

# 4) 수동 E2E (서버 + 사이드카 불필요, 웹은 dev proxy 사용)
# Manual: `pnpm --filter @tunareader/server dev`, `pnpm --filter @tunareader/web dev` 기동
# Manual: Task 03 플로우로 로그인 완료 → 쿠키 저장된 상태

# 4-1) 샘플 PDF 준비
ls /tmp/sample.pdf || curl -sSL -o /tmp/sample.pdf https://www.africau.edu/images/default/sample.pdf

# 4-2) 업로드
curl -s -b cookie.txt -F "file=@/tmp/sample.pdf" http://localhost:3001/api/documents | jq -e '.id and .sha256' > /dev/null
echo "upload: $?"
# 기대: upload: 0

# 4-3) 목록
curl -s -b cookie.txt http://localhost:3001/api/documents | jq '.items | length'
# 기대: 1 이상

# 4-4) 파일 실제 저장 확인
find data/pdfs -name original.pdf | head -1
# 기대: 경로 출력됨

# 4-5) 크기 초과 거절
dd if=/dev/urandom of=/tmp/big.pdf bs=1M count=60 2>/dev/null
printf '%%PDF-1.4\n' | cat - /tmp/big.pdf > /tmp/big-prefixed.pdf
curl -s -o /dev/null -w "%{http_code}\n" -b cookie.txt -F "file=@/tmp/big-prefixed.pdf" http://localhost:3001/api/documents
# 기대: 413

# 4-6) 비PDF 거절
echo "not a pdf" > /tmp/fake.pdf
curl -s -o /dev/null -w "%{http_code}\n" -b cookie.txt -F "file=@/tmp/fake.pdf" http://localhost:3001/api/documents
# 기대: 400
```

## Risks

- **formData 메모리 버퍼링**: Hono `c.req.formData()`는 전체 바디를 메모리에 올림. 50MB면 수용 가능하나 동시 업로드 10건이면 500MB 사용. 향후 `@fastify/multipart` 스타일 스트리밍 도입 검토 필요(M1 이후)
- **SHA-256 중복 업로드**: 동일 파일 재업로드 시 현재 설계는 **새 docId로 별도 row 생성**. sha256 인덱스는 있으나 UNIQUE 아님. "이미 업로드된 문서입니다"는 M1에서 도입 검토
- **디스크 공간 고갈**: `data/pdfs`가 같은 볼륨에 있어 디스크 가득 차면 서버 장애. 운영에서는 별도 파티션 마운트 권장(Task 07 INSTALL.md에 명시)
- **cleanup race**: DB INSERT 실패 → 파일 unlink 시점 사이에 동일 경로 재사용은 없음(docId 고유)이지만, fsync 실패 등 드문 경우 고아 파일 발생 가능. M1 이후 주기적 정리 잡 추가
- **권한 체크 누락**: `:id/original` 엔드포인트에서 user_id 비교 실수 시 타 유저 파일 유출. 테스트에 **다른 유저 문서 조회 시 404** 케이스 필수
- **Path traversal**: docId·userId는 서버 생성 값(nanoid)이라 안전. 그래도 `path.resolve`로 `DATA_DIR` 하위인지 검증하는 가드 추가 권장

## Scope boundary

이 Task에서 **수정 금지**:
- `apps/server/src/auth/**`, `apps/server/src/routes/health.ts` (Task 02, 03)
- `packages/db/src/schema.ts` — `documents` 테이블 변경 금지 (Task 01에서 확정). 새 컬럼이 필요하면 revision 요청
- `sidecar/**` (Task 06)
- `scripts/systemd/**`, `scripts/build-prod.sh` (Task 07)
- `apps/web/src/routes/login.tsx`, `auth.callback.tsx` (Task 04)

이 Task가 건드리는 영역: `apps/server/src/documents/**`, `app.ts`에 라우트 등록 1줄, `apps/web/src/components/upload-*`, `document-list.tsx`, `lib/api-documents.ts`, `hooks/use-documents.ts`, `routes/index.tsx` (업로드·목록 섹션만), `packages/shared/src/documents.ts`.
