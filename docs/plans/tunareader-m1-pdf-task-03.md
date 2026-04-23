---
plan: tunareader-m1-pdf
task: 03
title: 서버 측 잡 큐 + 워커 + 파싱 API
depends_on: [01, 02]
parallel_group: B
---

# Task 03 — 서버 측 잡 큐 + 워커 + 파싱 API

## Changed files

**새 파일**:
- `apps/server/src/jobs/queue.ts` — 잡 큐 함수 (enqueue/claim/mark*/reenqueue)
- `apps/server/src/jobs/worker.ts` — 인프로세스 워커 루프
- `apps/server/src/jobs/__tests__/queue.spec.ts` — vitest (전이 테스트)
- `apps/server/src/jobs/__tests__/worker.spec.ts` — vitest (사이드카 모킹, 성공/실패/retry)
- `apps/server/src/parsing/blocks-loader.ts` — 파싱 완료 시 blocks.json 로드 + DB bulk insert
- `apps/server/src/parsing/routes.ts` — 파싱 관련 API 라우트
- `apps/server/src/parsing/__tests__/routes.spec.ts` — 엔드포인트 테스트

**수정**:
- `apps/server/src/documents/routes.ts` — 업로드 성공 응답 **후** `enqueueParseJob(docId)` 호출 추가
- `apps/server/src/documents/service.ts` — `createDocument`의 반환 처리 지점에서 jobs 연결 (또는 routes.ts에서 직접 호출)
- `apps/server/src/app.ts` — `app.route('/api/documents', parsingRoutes)`는 기존 routes.ts와 **같은 prefix**이므로 `parsing/routes.ts`를 `documents/routes.ts`에 합치거나 별도 마운트 시 subpath 충돌 회피. **권고**: `parsing/routes.ts`는 `app.route('/api/documents', parseSubApp)`로 `:id/parse-*`, `:id/markdown`, `:id/blocks`, `:id/attachments/*` 경로만 담당
- `apps/server/src/index.ts` — 서버 기동 시 `worker.start()`, 종료 시 `worker.stop()` 및 `reenqueueStuck()` 호출
- `apps/server/src/env.ts` — env 추가: `PARSE_JOB_POLL_MS`(default 2000), `PARSE_JOB_RETRY_MAX`(default 1), `PARSE_JOB_TIMEOUT_MS`(default 1800000)
- `apps/server/src/sidecar/client.ts` — `sidecarParse(req, signal)` 함수 추가 (기존 `sidecarHealth`, `sidecarEcho` 패턴 그대로)
- `apps/server/package.json` — deps 변경 없음 (기존 better-sqlite3, drizzle, nanoid 활용)
- `packages/shared/src/parsing.ts` — 새 파일. 공유 zod 스키마 (`ParseJobStatus`, `DocumentBlock`, `ParseStatusResponse`)
- `packages/shared/src/index.ts` — export 추가

## Change description

### 1. Queue API (`jobs/queue.ts`)

```ts
export type ParseJobStatus = 'queued'|'processing'|'succeeded'|'failed'|'canceled';

export function enqueueParseJob(db, opts: { documentId: string }): { jobId: string }
export function claimNextJob(db): { id: string; documentId: string; attempts: number } | null
export function markProcessing(db, jobId: string): void            // sets started_at, status=processing
export function markSucceeded(db, jobId: string): void             // sets finished_at, status=succeeded
export function markFailed(db, jobId: string, error: string, retry: boolean): void
  // retry=true → status=queued, attempts++, last_error 보존, started_at/finished_at 리셋
  // retry=false → status=failed
export function reenqueueStuck(db): number
  // 서버 시작 시: processing인 잡을 queued로 되돌림 (attempts는 보존), 반환값 = 건수
export function getParseStatus(db, documentId: string): { status: ParseJobStatus; attempts: number; lastError?: string; startedAt?: number; finishedAt?: number; latestJobId: string } | null
```

**원자적 clam**: SQLite의 `UPDATE ... WHERE id = (SELECT id FROM parse_jobs WHERE status='queued' ORDER BY created_at LIMIT 1) RETURNING *` 패턴. better-sqlite3 3.38+ RETURNING 지원.

동시성 1이지만 race 방지를 위해 반드시 UPDATE...WHERE의 원자성 활용. 트랜잭션 감쌀 필요는 없음(단일 statement).

### 2. 워커 루프 (`jobs/worker.ts`)

```ts
export class ParseWorker {
  private timer?: NodeJS.Timeout;
  private running = false;
  private stopping = false;

  start() {
    logger.info('parse worker started');
    this.timer = setInterval(() => void this.tick(), env.PARSE_JOB_POLL_MS);
  }
  async stop() {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    // 진행 중 잡이 있으면 최대 5초 대기 후 강제 중단 (finally에서 processing 상태 그대로)
    const t0 = Date.now();
    while (this.running && Date.now() - t0 < 5000) await sleep(100);
    logger.info('parse worker stopped');
  }
  private async tick() {
    if (this.running || this.stopping) return;
    const job = claimNextJob(db);
    if (!job) return;
    this.running = true;
    try {
      await this.run(job);
    } finally {
      this.running = false;
    }
  }
  private async run(job) {
    markProcessing(db, job.id);
    const doc = await getDocument(db, job.documentId);  // storage_path 등
    const outDir = path.join(env.DATA_DIR, 'pdfs', doc.userId, doc.id);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), env.PARSE_JOB_TIMEOUT_MS);
    try {
      const result = await sidecarParse({ documentId: doc.id, pdfPath: doc.storedPath, outDir, device: 'cpu' }, controller.signal);
      if (result.status !== 'succeeded') throw new SidecarError(result.error ?? 'unknown');
      await loadBlocksIntoDb(db, doc.id, result.blocksPath);
      updateDocumentStatus(db, doc.id, 'parsed');
      markSucceeded(db, job.id);
      logger.info({ jobId: job.id, tookMs: result.tookMs }, 'parse succeeded');
    } catch (err) {
      const retry = job.attempts + 1 <= env.PARSE_JOB_RETRY_MAX;
      markFailed(db, job.id, String(err), retry);
      if (!retry) updateDocumentStatus(db, doc.id, 'failed');
      logger.warn({ jobId: job.id, err: String(err), retry }, 'parse failed');
    } finally {
      clearTimeout(timeout);
    }
  }
}
```

### 3. `blocks-loader.ts`

```ts
export async function loadBlocksIntoDb(db, documentId: string, blocksPath: string): Promise<number> {
  const text = await fs.readFile(blocksPath, 'utf8');
  const raw = JSON.parse(text) as Array<{ page:number, block_type:string, bbox:object, md_offset_start:number, md_offset_end:number, heading_level?:number, text_preview:string }>;
  // 기존 blocks 삭제(재파싱 대비)
  db.delete(document_blocks).where(eq(document_blocks.document_id, documentId)).run();
  // bulk insert, transaction
  db.transaction(() => {
    for (const b of raw) {
      db.insert(document_blocks).values({
        id: nanoid(21), document_id: documentId,
        page: b.page, block_type: b.block_type as any,
        bbox_json: JSON.stringify(b.bbox),
        md_offset_start: b.md_offset_start, md_offset_end: b.md_offset_end,
        heading_level: b.heading_level ?? null,
        text_preview: (b.text_preview ?? '').slice(0, 200),
      }).run();
    }
  });
  return raw.length;
}
```

재파싱 시 **기존 blocks 삭제 후 재insert**. `user_selections.block_id`는 `ON DELETE SET NULL`이므로 자동 무효화(Task 05에서 IoU 재매칭 가능).

### 4. 파싱 API 라우트 (`parsing/routes.ts`)

모두 `requireAuth` 적용 후 **소유자 검증**:

| 메서드 | 경로 | 동작 |
|---|---|---|
| POST | `/api/documents/:id/parse` | 현재 상태가 `parsed`/`failed`이면 재인큐, `parsing`/`queued`면 409 |
| GET | `/api/documents/:id/parse-status` | `{ documentStatus, job: { status, attempts, lastError?, startedAt?, finishedAt? } | null }` |
| GET | `/api/documents/:id/markdown` | `parsed` 상태면 `markdown.md` 스트리밍, 아니면 404 `{ error:'not_parsed' }` |
| GET | `/api/documents/:id/blocks` | 쿼리 `?page=N`(선택), `?type=heading`(선택). `parsed`일 때만 200, 외엔 409. 응답 `{ items: DocumentBlock[] }` |
| GET | `/api/documents/:id/attachments/:name` | `attachments/{name}` 서빙. 이름 sanitize (slash, dotdot 거부), path.resolve 후 `DATA_DIR` 하위 검증. 파일 없으면 404 |

`DocumentBlock` 응답 형식 (`packages/shared/src/parsing.ts` 정의):
```ts
z.object({
  id: z.string(),
  page: z.number().int().positive(),
  blockType: z.enum([...]),
  bbox: z.object({ x0:z.number(), y0:z.number(), x1:z.number(), y1:z.number() }),
  mdOffsetStart: z.number().int(),
  mdOffsetEnd: z.number().int(),
  headingLevel: z.number().int().min(1).max(6).nullable(),
  textPreview: z.string(),
});
```

### 5. 업로드 훅업

`documents/routes.ts`의 `POST /api/documents` 핸들러에서 성공 응답 **직전** `enqueueParseJob(db, { documentId: doc.id })` 호출. 인큐는 **동기**, 실패 시 응답에 경고 필드 추가하지 말고 로그만 (업로드 자체는 성공). `updateDocumentStatus(doc.id, 'uploaded')`는 기본값이라 생략.

### 6. 서버 시작/종료 훅

`index.ts`:
```ts
// 시작 직후
const recovered = reenqueueStuck(db);
if (recovered > 0) logger.warn({ count: recovered }, 'reenqueued stuck jobs');
const worker = new ParseWorker();
worker.start();

// 종료 훅에 추가
async function shutdown(signal: string) {
  await worker.stop();
  server.close(...);
}
```

### 7. 테스트

**`queue.spec.ts`** (4건 이상):
1. enqueue → claim → markProcessing → markSucceeded 전이
2. markFailed(retry=true) → status=queued, attempts=1
3. markFailed(retry=false) → status=failed
4. reenqueueStuck: processing → queued, attempts 보존

**`worker.spec.ts`** (3건 이상):
1. 성공 경로 — sidecarParse 모킹(`mockResolvedValue({ status:'succeeded', blocksPath:... })`) + blocks.json 파일 스텁 → worker.tick() 한 번 → DB에 blocks 삽입, documents.status='parsed', parse_jobs.status='succeeded'
2. 실패 + retry — sidecarParse 모킹이 Error throw → markFailed(retry=true) → 다음 tick에 재시도 → 두 번째 Error → markFailed(retry=false) → documents.status='failed'
3. stop() — 진행 중 tick이 있으면 대기 후 종료

**`routes.spec.ts`** (5건 이상):
1. `POST /parse`: `uploaded` 상태에서 409(이미 큐에 있음) — 업로드 자동 인큐 때문
2. `POST /parse`: `failed` 상태 → 200 + 재인큐
3. `GET /parse-status`: 응답 구조
4. `GET /markdown`: not_parsed면 404, parsed면 200 + 본문
5. `GET /attachments/:name`: `..` 포함 이름이면 400

각 테스트는 in-memory SQLite + migration helper. sidecar client는 vitest `vi.mock()`.

## Dependencies

- **선행 Task**: Task 01 (테이블 3개), Task 02 (사이드카 `/parse`)
- **npm 패키지**: 신규 없음
- **env 신규**: `PARSE_JOB_POLL_MS`, `PARSE_JOB_RETRY_MAX`, `PARSE_JOB_TIMEOUT_MS`

## Verification

```bash
# 1) 타입 체크
pnpm --filter @tunareader/server typecheck

# 2) 단위 테스트
pnpm --filter @tunareader/server test
# 기대: queue.spec (4+), worker.spec (3+), routes.spec (5+) 모두 passed

# 3) 수동 E2E (Task 02 사이드카 + 업로드 cookie 필요)
# Manual: pnpm sidecar:dev / pnpm --filter @tunareader/server dev / cookie.txt 확보(M0 Task 03)

# 3-1) 업로드 후 자동 인큐 확인
curl -s -b cookie.txt -F "file=@/tmp/sample.pdf" http://localhost:3001/api/documents | jq .id
DOC=$(curl -s -b cookie.txt http://localhost:3001/api/documents | jq -r '.items[0].id')
sqlite3 data/tunareader.db "SELECT status, attempts FROM parse_jobs WHERE document_id='$DOC';"
# 기대: queued|0  또는 processing|0 (워커가 집었으면)

# 3-2) 상태 폴링
for i in 1 2 3; do
  sleep 5
  curl -s -b cookie.txt http://localhost:3001/api/documents/$DOC/parse-status | jq '{doc: .documentStatus, jobStatus: .job.status}'
done
# 기대: 마지막엔 doc=parsed, jobStatus=succeeded (샘플 PDF는 작아 수 초 안 끝남)

# 3-3) 마크다운
curl -s -b cookie.txt http://localhost:3001/api/documents/$DOC/markdown | head -c 200
# 기대: 파싱된 마크다운 프리뷰

# 3-4) 블록 쿼리
curl -s -b cookie.txt "http://localhost:3001/api/documents/$DOC/blocks?page=1" | jq '.items | length'
# 기대: 1 이상

# 3-5) 재파싱
curl -s -X POST -b cookie.txt http://localhost:3001/api/documents/$DOC/parse | jq .ok
# 기대: true (또는 409 if 이미 parsed 직후라면 상태 조건 검토)

# 3-6) 서버 재시작 복구 시뮬레이션
sqlite3 data/tunareader.db "UPDATE parse_jobs SET status='processing' WHERE document_id='$DOC';"
# Manual: 서버 재시작 → 로그에 'reenqueued stuck jobs count=1' 확인
sqlite3 data/tunareader.db "SELECT status FROM parse_jobs WHERE document_id='$DOC' ORDER BY created_at DESC LIMIT 1;"
# 기대: queued

# 3-7) path traversal 방어
curl -s -o /dev/null -w "%{http_code}\n" -b cookie.txt "http://localhost:3001/api/documents/$DOC/attachments/..%2F..%2Fetc%2Fpasswd"
# 기대: 400
```

## Risks

- **워커가 서버 프로세스 내**: 파싱 중 Node 이벤트 루프는 자유롭지만 사이드카 HTTP 호출은 fetch로 비동기이므로 블로킹 없음. 그러나 `loadBlocksIntoDb`의 대량 insert는 동기(better-sqlite3). 블록 10k개면 수백ms 블로킹 가능 — 허용 범위
- **워커 duplicate 방지**: 서버 인스턴스가 1개라는 전제. 실수로 2개 기동 시 경쟁. systemd 유닛(M0 Task 07)이 단일 프로세스 보장
- **타임아웃 후 사이드카 상태**: AbortController abort 시 사이드카는 실행 중인 Python 프로세스. 사이드카 측에서도 cancellation 처리가 이상적이나 M1에서는 **타임아웃 후 서버는 failed로 기록하고 사이드카의 고아 작업은 그냥 종료** 허용. OOM 위험은 별개 리스크
- **`POST /parse` 재인큐 race**: 상태 체크와 insert 사이의 race는 트랜잭션으로 방지. `BEGIN → SELECT status → CHECK → INSERT → COMMIT`
- **blocks.json 파싱 실패**: Task 02가 malformed JSON을 쓰면 worker가 예외 → failed. 재시도하더라도 동일 결과. 완만한 실패. 로그에 경로 포함
- **`document_blocks` 재파싱 시 기존 하이라이트 block_id 무효화**: 의도된 동작(스키마 `ON DELETE SET NULL`). Task 05의 IoU 재매칭 혹은 조회 시 재매칭 로직으로 복구 — M1에서는 **단순히 NULL로 두고 하이라이트는 여전히 bbox로 렌더**
- **동시 업로드 → 큐 적체**: 동시성 1이므로 10개 업로드하면 순차 처리. 사용자 입장에서 "대기 중"이 길어질 수 있음. UI에서 큐 위치 표시는 M2 이후

## Scope boundary

이 Task에서 **수정 금지**:
- `packages/db/src/schema.ts` (Task 01에서 확정)
- `sidecar/py/**` (Task 02)
- `apps/web/**` (Task 04, 05, 06)
- `apps/server/src/auth/**`, `apps/server/src/routes/health.ts` (M0)
- `apps/server/src/documents/routes.ts`의 **기존 핸들러 로직** — 업로드 훅업(1~2줄 추가)만 허용
- `apps/server/src/sidecar/client.ts`의 기존 `sidecarHealth`, `sidecarEcho` — 신규 `sidecarParse` 추가만
- `scripts/**`, `INSTALL.md`

이 Task가 건드리는 영역: `apps/server/src/jobs/**`, `apps/server/src/parsing/**`, `apps/server/src/sidecar/client.ts`에 함수 1개 추가, `apps/server/src/documents/routes.ts`에 훅업 한 줄, `apps/server/src/env.ts`에 env 3개, `apps/server/src/index.ts`에 워커 start/stop + reenqueueStuck 호출, `apps/server/src/app.ts`에 parsingRoutes 마운트, `packages/shared/src/parsing.ts`.
