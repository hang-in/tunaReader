---
plan: tunareader-m2
task: 05
title: Docling 폴백 자동화
depends_on: [03, 04]
parallel_group: B
---

# Task 05 — Docling 폴백 자동화

## Changed files

**수정**:
- `apps/server/src/jobs/worker.ts` — `runParse`에 backend 상태 머신 추가(Marker 실패 시 Docling 재시도)
- `apps/server/src/jobs/queue.ts` — `markFailed`에 `backend` 기록 선택(또는 별도 `recordBackend` 함수)
- `apps/server/src/sidecar/client.ts` — `sidecarParse`에 `backend` 파라미터 전달(Task 03 타입 확장)
- `apps/server/src/parsing/__tests__/` — worker 폴백 테스트 추가

**새 파일**: 없음 (기존 모듈 확장만)

## Change description

### A. 폴백 상태 머신

재파싱 잡의 실행 흐름(의사 코드):

```
runParse(job):
  backend = job.backend || 'marker'   // 재시도 시 이전 backend 유지
  markProcessing(job)
  try:
    result = sidecarParse({ ..., backend })
    if result.status != 'succeeded': throw SidecarError(result.error)
    loadBlocksIntoDb(doc.id, result.blocksPath)
    updateDocumentStatus(doc.id, 'parsed')
    recordBackend(job.id, backend)   // 성공한 backend 기록
    markSucceeded(job.id)
    enqueueEmbedJob(doc.id)
  catch err:
    if backend == 'marker' && attempts < RETRY_MAX:
      // Marker 실패 → Docling 재시도 (같은 잡, attempts++)
      markFailed(job.id, err, retry=true, nextBackend='docling')
      // 다음 tick에서 backend='docling'으로 재진입
    else:
      markFailed(job.id, err, retry=false)
      updateDocumentStatus(doc.id, 'failed')
```

핵심 포인트:
- `parse_jobs`에 **컬럼 `backend` 이미 추가**(Task 01). `markFailed(retry=true)` 시 `next_backend`도 UPDATE
- 다음 tick이 `claimNextJob`할 때 해당 잡의 `backend` 컬럼 기준으로 실행
- `markSucceeded` 시점의 backend를 **그대로 유지**(`recordBackend` 호출 또는 `markSucceeded`가 현재 backend를 함께 기록)
- Docling도 실패 시 최종 failed로 종결. attempts는 **Marker 1회 + Docling 1회 = 2**가 자연스럽지만 **RETRY_MAX=1** 기준으로 도달. 정책: **Marker 첫 시도 실패는 attempts 증가 없이 backend만 교체 후 즉시 재진입**이 가장 사용자 친화적. 단순화를 위해 **attempts 증가 + 다음 tick 대기**로 구현

### 정책 결정

두 모델 중 선택:

**A) 즉시 폴백(같은 tick 내)**: Marker 실패 즉시 Docling 시도. 총 1회의 `runParse` 내 두 번 호출. 사용자 대기 짧음. 구현 약간 복잡(중첩 try/catch)
**B) 다음 tick 폴백**: Marker 실패 → `markFailed(retry=true, nextBackend='docling')` → 다음 polling(2초) 후 새 tick에서 Docling 실행. 구현 단순. 사용자 대기 +2초

**추천: B**. 이유 — worker 루프 상태 기계가 간단하고, attempts/상태 전이가 투명하게 DB에 기록됨. 재시작 내구성과 잘 맞음.

### B. `markFailed` 시그니처 확장

```ts
// apps/server/src/jobs/queue.ts
export function markFailed(
  db: DB,
  jobId: string,
  error: string,
  opts: { retry: boolean; nextBackend?: 'marker' | 'docling' }
): void {
  if (opts.retry) {
    db.update(parse_jobs).set({
      status: 'queued',
      attempts: sql`${parse_jobs.attempts} + 1`,
      last_error: error,
      started_at: null,
      finished_at: null,
      backend: opts.nextBackend ?? parse_jobs.backend,
    }).where(eq(parse_jobs.id, jobId)).run();
  } else {
    db.update(parse_jobs).set({
      status: 'failed',
      attempts: sql`${parse_jobs.attempts} + 1`,
      last_error: error,
      finished_at: Date.now(),
    }).where(eq(parse_jobs.id, jobId)).run();
  }
}
```

**주의**: M1 `markFailed(jobId, err, retry: boolean)` 시그니처가 이미 있음. 본 Task에서 **두 번째 인자 개체화**로 확장(호출부 전부 수정 필요). 또는 오버로드. 호출부는 embed-queue 유사 함수와 worker 2곳.

### C. `sidecarParse` 호출에 backend 전달

```ts
// apps/server/src/sidecar/client.ts
export interface SidecarParseRequest {
  documentId: string;
  pdfPath: string;
  outDir: string;
  device?: 'cpu' | 'auto';
  backend?: 'marker' | 'docling';
}
export async function sidecarParse(req: SidecarParseRequest, signal?: AbortSignal) {
  const res = await fetch(`${env.PY_SIDECAR_URL}/parse`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ document_id: req.documentId, pdf_path: req.pdfPath, out_dir: req.outDir, device: req.device ?? 'cpu', backend: req.backend ?? 'marker' }),
    signal,
  });
  if (!res.ok) throw new SidecarError(`parse_${res.status}`);
  return res.json() as Promise<{ status: 'succeeded'|'failed'; /* ... */ }>;
}
```

### D. worker `runParse` 업데이트

```ts
private async runParse(job: { id: string; documentId: string; attempts: number; backend: 'marker'|'docling'|null }) {
  const backend = job.backend ?? 'marker';
  markProcessing(db, job.id);
  logger.info({ jobId: job.id, backend }, 'parse start');

  const doc = await getDocument(db, job.documentId);
  const outDir = path.join(env.DATA_DIR, 'pdfs', doc.userId, doc.id);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), env.PARSE_JOB_TIMEOUT_MS);

  try {
    const result = await sidecarParse({ documentId: doc.id, pdfPath: doc.storedPath, outDir, backend }, controller.signal);
    if (result.status !== 'succeeded') throw new SidecarError(result.error ?? 'unknown');

    await loadBlocksIntoDb(db, doc.id, result.blocksPath);
    updateDocumentStatus(db, doc.id, 'parsed');
    db.update(parse_jobs).set({ backend }).where(eq(parse_jobs.id, job.id)).run(); // 성공 backend 기록
    markSucceeded(db, job.id);
    enqueueEmbedJob(db, { documentId: doc.id });
    logger.info({ jobId: job.id, backend, tookMs: result.tookMs }, 'parse succeeded');
  } catch (err) {
    if (backend === 'marker' && job.attempts < env.PARSE_JOB_RETRY_MAX) {
      // Marker 첫 실패 → Docling으로 전환
      markFailed(db, job.id, String(err), { retry: true, nextBackend: 'docling' });
      logger.warn({ jobId: job.id, err: String(err) }, 'marker failed, will retry with docling');
    } else {
      markFailed(db, job.id, String(err), { retry: false });
      updateDocumentStatus(db, doc.id, 'failed');
      logger.error({ jobId: job.id, backend, err: String(err) }, 'parse failed terminally');
    }
  } finally {
    clearTimeout(timeout);
  }
}
```

### E. `claimNextJob` 조정

기존 `claimNextJob`이 `{ id, documentId, attempts }`를 반환하는데 `backend`도 포함해야 함:

```ts
// queue.ts
export function claimNextJob(db) {
  const row = db.prepare(`UPDATE parse_jobs SET status='processing', started_at=?
                          WHERE id = (SELECT id FROM parse_jobs WHERE status='queued' ORDER BY created_at LIMIT 1)
                          RETURNING id, document_id AS documentId, attempts, backend`).get(Date.now());
  return row ?? null;
}
```

### F. 테스트

**`parsing/__tests__/worker-fallback.spec.ts`** (1건):

```ts
it('Marker 실패 → 다음 tick에서 Docling 재시도 → 성공', async () => {
  const db = setupInMemoryDb();
  enqueueParseJob(db, { documentId: 'd1' });

  const sidecarMock = vi.spyOn(client, 'sidecarParse')
    .mockRejectedValueOnce(new Error('marker boom'))
    .mockResolvedValueOnce({ status: 'succeeded', blocksPath: '/tmp/blocks.json', ... });
  // blocks.json 스텁도 준비

  const worker = new ParseWorker();
  await worker.tickOnce();  // 1st tick: marker 실패
  expect(getJob(db).backend).toBe('docling');
  expect(getJob(db).status).toBe('queued');
  expect(getJob(db).attempts).toBe(1);

  await worker.tickOnce();  // 2nd tick: docling 성공
  expect(getJob(db).status).toBe('succeeded');
  expect(getJob(db).backend).toBe('docling');
  expect(sidecarMock).toHaveBeenCalledTimes(2);
  expect(sidecarMock.mock.calls[0][0].backend).toBe('marker');
  expect(sidecarMock.mock.calls[1][0].backend).toBe('docling');
});
```

`tickOnce()`가 없으면 worker에 public test helper를 제공하거나 `private tick`을 testing용 `protected`로 노출.

## Dependencies

- **선행 Task**: Task 03 (사이드카 `/parse` backend 파라미터 지원), Task 04 (`enqueueEmbedJob`, worker 구조)
- **npm 패키지**: 신규 없음

## Verification

```bash
# 1) 타입 체크
pnpm --filter @tunareader/server typecheck

# 2) 단위 테스트
pnpm --filter @tunareader/server test
# 기대: worker-fallback.spec passed + 기존 전부 passed

# 3) 수동 E2E: Marker 실패를 인위적으로 유도
# 방법: 매우 손상된 PDF 업로드 — Marker 파싱 에러 유발
# Manual: 서버 기동 + 사이드카 기동 (Docling 설치 완료 상태)
# Manual: 업로드 후 상태 관찰:
sqlite3 data/tunareader.db "SELECT status, attempts, backend, last_error FROM parse_jobs ORDER BY created_at DESC LIMIT 1;" 
# 기대(중간 상태): queued|1|docling|"marker ..." (또는 같은 row의 진행 흐름 확인)
# 기대(최종): succeeded|1|docling or failed|2|docling (Docling도 실패면)

# 4) 서버 로그에 전환 메시지
journalctl -u tunareader-server -n 50 | grep -E 'marker failed|parse succeeded'  # 운영 환경
# Dev 환경에서는 콘솔 출력 확인
```

## Risks

- **`markFailed` 시그니처 변경**: 기존 호출부(worker 내부, 혹은 embed-queue에서도 유사 함수가 있다면) 전부 업데이트 필요. 미갱신 시 컴파일 에러 — tsc로 포착
- **Docling도 실패**: 최종 `failed` 상태. 사용자는 수동 재시도 가능(M1의 `POST /parse`), 이때 `backend`는 NULL로 리셋하고 Marker부터 재시작하는 게 자연스러움 — 구현: 수동 재시도 시 `backend=NULL`로 명시 UPDATE 후 enqueue
- **timeout 처리**: 타임아웃은 Marker·Docling 둘 다 동일한 `PARSE_JOB_TIMEOUT_MS` 적용. Docling이 훨씬 빠른 경우가 많으므로 보수적 상한 유지
- **블록 스키마 호환**: Task 03의 Docling extractor가 Marker와 동일 JSON 스키마를 내야 함. 불일치 시 `loadBlocksIntoDb`가 실패 → Docling 성공 경로에서 에러. Task 03 Verification에서 보장 필요
- **attempts 해석**: `attempts`는 **"현재 진입 카운트"**로 해석. Marker 1회 + Docling 1회로 끝. RETRY_MAX=1을 초과하면 최종 failed
- **DB 트랜잭션**: `markFailed`의 단일 UPDATE는 원자적. worker 프로세스 크래시 시 `started_at` 잔존 가능 → `reenqueueStuck`이 복구
- **동일 문서의 중복 잡**: 사용자가 수동 재파싱을 여러 번 누르면 여러 `queued` 잡 생성 가능. 기존 `parse` API(M1 Task 03)가 "이미 처리 중이면 409"로 방어. 본 Task는 그 로직 건드리지 않음

## Scope boundary

이 Task에서 **수정 금지**:
- `packages/db/**` (Task 01, 02)
- `sidecar/py/**` (Task 03)
- `apps/web/**` (Task 07)
- `apps/server/src/auth/**`, `documents/**`, `selections/**`
- `apps/server/src/chunking/**`, `embedding/**`, `jobs/embed-queue.ts` (Task 04)
- `apps/server/src/search/**` (Task 06)

이 Task가 건드리는 영역: `apps/server/src/jobs/worker.ts`의 `runParse`, `apps/server/src/jobs/queue.ts`의 `markFailed`·`claimNextJob` 시그니처, `apps/server/src/sidecar/client.ts`의 `sidecarParse` 인터페이스 확장, `apps/server/src/parsing/__tests__/worker-fallback.spec.ts`(신규).
