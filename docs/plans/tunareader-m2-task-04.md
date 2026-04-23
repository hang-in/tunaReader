---
plan: tunareader-m2
task: 04
title: 청킹 + 임베딩 잡(워커 확장)
depends_on: [01, 02, 03]
parallel_group: B
---

# Task 04 — 청킹 + 임베딩 잡(워커 확장)

## Changed files

**새 파일 (서버)**:
- `apps/server/src/chunking/markdown-chunker.ts` — 청킹 알고리즘
- `apps/server/src/chunking/__tests__/chunker.spec.ts` — 4건 이상
- `apps/server/src/embedding/service.ts` — 청킹 → 토큰화 → 임베딩 → DB 저장 오케스트레이션
- `apps/server/src/embedding/__tests__/embed-worker.spec.ts` — 2건 이상
- `apps/server/src/jobs/embed-queue.ts` — enqueue/claim/mark* 함수 (parse-queue 패턴 복제)

**수정**:
- `apps/server/src/jobs/worker.ts` — 워커 루프에 embed 분기 추가, parse 성공 시 embed enqueue 훅
- `apps/server/src/jobs/queue.ts` — `markSucceeded`에서 embed 자동 enqueue 훅(또는 worker에서 호출)
- `apps/server/src/sidecar/client.ts` — `sidecarEmbed(texts, signal)`, `sidecarTokenize(text, signal)` 추가
- `apps/server/src/parsing/routes.ts` — `GET /api/documents/:id/embed-status` 추가, `POST /api/documents/:id/reembed` 추가
- `apps/server/src/index.ts` — 서버 시작 시 `reenqueueStuck`(embed_jobs 포함) 호출
- `apps/server/src/env.ts` — env 추가: `EMBED_JOB_RETRY_MAX`, `EMBED_BATCH_SIZE`, `CHUNK_TARGET_TOKENS`, `CHUNK_OVERLAP_TOKENS`
- `packages/shared/src/parsing.ts` 또는 신규 `packages/shared/src/chunks.ts` — `ChunkSchema`, `EmbedStatusResponse`

## Change description

### A. 청킹 알고리즘 (`markdown-chunker.ts`)

입력: `markdown: string`, `blocks: DocumentBlock[]`, `tokenize: (text) => Promise<number>`(사이드카 호출), `target: number`, `overlap: number`

단계:
1. **섹션 분할**: 마크다운을 헤딩 경계로 나눔. 각 섹션의 `sectionPath`(예: `"h1. Introduction > h2. Scope"`), `mdOffsetStart/End`, `headingBlockIds` 계산
2. **섹션 내 재분할**:
   - 섹션 텍스트를 토큰화(사이드카 `/tokenize` 1회 호출) → `token_count`
   - `token_count <= target` → 섹션 전체가 1 청크
   - 초과 시 문단 경계(`\n\n`)로 2차 분할 시도
   - 여전히 초과 시 문장 경계(`. ` `\n` 등) 3차 분할
   - 토큰 단위로 슬라이싱(슬라이딩 윈도우): `start=0`, `end=target`, 이후 `start += target - overlap`
3. **block_ids 매칭**: 각 청크의 `mdOffsetStart/End`와 `document_blocks`의 `md_offset_start/end` 구간 겹침으로 `block_ids` 배열 계산
4. **page 범위**: 해당 block들의 `page.min`, `page.max`

반환: `Chunk[]` (DB 스키마와 동일)

**토큰 수 최적화**: 사이드카 `/tokenize`는 섹션 단위 1회만 호출. 슬라이싱은 **문자 기반**으로 진행하고 마지막에 한 번 더 `/tokenize`로 각 청크 토큰 수 확정. 배치화: 섹션 여러 개를 한 번에 보내는 옵션 고려(M2는 단순화)

테스트 시엔 `tokenize`를 mock으로 주입(공백 split 등).

### B. 임베딩 서비스 (`embedding/service.ts`)

```ts
export async function runEmbedJob(db: DB, jobId: string, opts: { documentId: string }): Promise<void> {
  // 1) 마크다운 + blocks 로드
  const doc = getDocument(db, opts.documentId);
  if (doc.status !== 'parsed') throw new Error('not_parsed');
  const mdPath = path.join(env.DATA_DIR, 'pdfs', doc.userId, doc.id, 'markdown.md');
  const markdown = await fs.readFile(mdPath, 'utf8');
  const blocks = selectBlocks(db, opts.documentId);

  // 2) 기존 청크·벡터·FTS 삭제
  await deleteChunkArtifacts(db, opts.documentId);

  // 3) 청킹
  const chunks = await chunkMarkdown(markdown, blocks, {
    target: env.CHUNK_TARGET_TOKENS,
    overlap: env.CHUNK_OVERLAP_TOKENS,
    tokenize: (text) => sidecarTokenize(text).then(t => t.split(/\s+/).length),
  });

  // 4) 청크 INSERT + FTS (토큰화는 사이드카 호출)
  db.transaction(() => {
    for (const c of chunks) {
      const chunkId = nanoid(21);
      db.insert(document_chunks).values({...}).run();
      c.__id = chunkId;
    }
  });

  // 5) FTS 삽입 (토큰화는 별도 배치)
  for (const batch of batchBy(chunks, 32)) {
    const tokensArr = await Promise.all(batch.map(c => sidecarTokenize(c.text)));
    db.transaction(() => {
      for (let i = 0; i < batch.length; i++) {
        upsertFts(db, batch[i].__id, tokensArr[i]);
      }
    });
  }

  // 6) 임베딩 (배치 처리)
  for (const batch of batchBy(chunks, env.EMBED_BATCH_SIZE)) {
    const { vectors } = await sidecarEmbed(batch.map(c => c.text));
    db.transaction(() => {
      for (let i = 0; i < batch.length; i++) {
        upsertVector(db, batch[i].__id, vectors[i]);
      }
    });
  }
}

async function deleteChunkArtifacts(db, documentId) {
  deleteVectorsByDoc(db, documentId);
  deleteFtsByDoc(db, documentId);
  db.delete(document_chunks).where(eq(document_chunks.document_id, documentId)).run();
}
```

`CASCADE`: `document_chunks` 삭제 → virtual table의 JOIN은 chunk_id 기반이라 물리적 삭제 필요 → `deleteVectorsByDoc`, `deleteFtsByDoc` 호출.

### C. `embed-queue.ts`

`parse-queue.ts` 패턴 복제:
- `enqueueEmbedJob(db, { documentId }) -> { jobId }`
- `claimNextEmbedJob(db)`
- `markEmbedProcessing`, `markEmbedSucceeded`, `markEmbedFailed(jobId, err, retry)`
- `reenqueueStuckEmbed(db)` — 서버 시작 시 호출

### D. Worker 확장 (`jobs/worker.ts`)

```ts
private async tick() {
  if (this.running || this.stopping) return;

  // Parse 잡 우선
  const parseJob = claimNextJob(db);
  if (parseJob) {
    this.running = true;
    try { await this.runParse(parseJob); }
    finally { this.running = false; }
    return;
  }

  // Embed 잡
  const embedJob = claimNextEmbedJob(db);
  if (embedJob) {
    this.running = true;
    try { await this.runEmbed(embedJob); }
    finally { this.running = false; }
  }
}

private async runParse(job) {
  markProcessing(db, job.id);
  // ... 기존 M1 로직 ...
  try {
    await sidecarParse(...);
    await loadBlocksIntoDb(db, doc.id, result.blocksPath);
    updateDocumentStatus(db, doc.id, 'parsed');
    markSucceeded(db, job.id);
    // ★ 신규: embed 자동 인큐
    enqueueEmbedJob(db, { documentId: doc.id });
  } catch (err) { /* ... */ }
}

private async runEmbed(job) {
  markEmbedProcessing(db, job.id);
  try {
    await runEmbedJob(db, job.id, { documentId: job.documentId });
    markEmbedSucceeded(db, job.id);
  } catch (err) {
    const retry = job.attempts + 1 <= env.EMBED_JOB_RETRY_MAX;
    markEmbedFailed(db, job.id, String(err), retry);
  }
}
```

### E. API 추가 (`parsing/routes.ts`)

- `GET /api/documents/:id/embed-status`: `{ latest: { status, attempts, lastError?, startedAt, finishedAt } | null, chunksCount }`
- `POST /api/documents/:id/reembed`: 기존 청크 삭제 + embed_jobs 인큐. 상태 `parsed`일 때만 허용(아니면 409)

기존 `/parse-status` 응답에 `embed` 축을 합치는 것도 가능하지만 **별도 엔드포인트 유지**(프론트가 따로 폴링)해서 라이프사이클을 분리.

### F. 사이드카 client 확장

```ts
// apps/server/src/sidecar/client.ts
export async function sidecarTokenize(text: string, signal?: AbortSignal): Promise<string> {
  const res = await fetch(`${env.PY_SIDECAR_URL}/tokenize`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text }), signal,
  });
  if (!res.ok) throw new SidecarError(`tokenize_${res.status}`);
  const data = await res.json() as { tokens: string };
  return data.tokens;
}

export async function sidecarEmbed(texts: string[], signal?: AbortSignal): Promise<{ vectors: number[][]; dim: number }> {
  const res = await fetch(`${env.PY_SIDECAR_URL}/embed`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ texts }), signal,
  });
  if (!res.ok) throw new SidecarError(`embed_${res.status}`);
  return res.json();
}
```

`AbortSignal.timeout(60_000)` 기본(임베딩은 배치당 수 초).

### G. 테스트

**`chunker.spec.ts`** (4건):
1. 섹션 1개 + 짧은 텍스트 → 청크 1개
2. 긴 섹션 + target=10, overlap=2 → 여러 청크, 오버랩 검증
3. block_ids 매칭 — blocks 배열 주입 → 청크별 block_ids 예상값
4. 빈 마크다운 → 빈 배열

**`embed-worker.spec.ts`** (2건):
1. 성공 경로 — 사이드카 tokenize·embed 모킹 + 청크 insert 확인
2. 사이드카 실패 → markEmbedFailed + retry 플래그

서버 기존 테스트(parse worker)가 깨지지 않는지도 재확인.

## Dependencies

- **선행 Task**: Task 01(테이블), Task 02(vec/fts helpers), Task 03(사이드카 /embed·/tokenize)
- **npm 패키지**: 신규 없음

## Verification

```bash
# 1) 타입 체크
pnpm --filter @tunareader/server typecheck

# 2) 단위 테스트
pnpm --filter @tunareader/server test
# 기대: chunker.spec(4+), embed-worker.spec(2+), 기존 32+ 전부 passed

# 3) 수동 E2E
# Manual: 서버·사이드카·웹 기동 + 파싱된 문서 1건 준비

# 3-1) 파싱 완료 후 자동 embed 인큐 확인
DOC=$(curl -s -b cookie.txt http://localhost:3001/api/documents | jq -r '.items[0].id')
sqlite3 data/tunareader.db "SELECT status, attempts FROM embed_jobs WHERE document_id='$DOC' ORDER BY created_at DESC LIMIT 1;"
# 기대: queued|0 또는 processing|0

# 3-2) 완료 대기 + 청크 수 확인
sleep 60
sqlite3 data/tunareader.db "SELECT status FROM embed_jobs WHERE document_id='$DOC' ORDER BY created_at DESC LIMIT 1;"
# 기대: succeeded
sqlite3 data/tunareader.db "SELECT COUNT(*) FROM document_chunks WHERE document_id='$DOC';"
# 기대: 1 이상

# 3-3) 벡터·FTS 삽입 확인
sqlite3 data/tunareader.db "SELECT COUNT(*) FROM chunks_vec WHERE chunk_id IN (SELECT id FROM document_chunks WHERE document_id='$DOC');"
sqlite3 data/tunareader.db "SELECT COUNT(*) FROM chunks_fts WHERE chunk_id IN (SELECT id FROM document_chunks WHERE document_id='$DOC');"
# 기대: document_chunks 수와 동일

# 3-4) embed-status API
curl -s -b cookie.txt http://localhost:3001/api/documents/$DOC/embed-status | jq '{status: .latest.status, chunks: .chunksCount}'
# 기대: { status: "succeeded", chunks: 1이상 }

# 3-5) 재임베딩
curl -s -X POST -b cookie.txt http://localhost:3001/api/documents/$DOC/reembed | jq .ok
# 기대: true (새 embed_jobs row 생성)

# 3-6) 서버 재시작 복구
sqlite3 data/tunareader.db "UPDATE embed_jobs SET status='processing' WHERE document_id='$DOC';"
# Manual: 서버 재시작 → 로그 'reenqueued stuck jobs (embed)'
```

## Risks

- **사이드카 호출 횟수**: 토큰화 2번(섹션+청크), 임베딩 1번. 수백 청크 문서에서 몇 번의 round-trip. 로컬이라 ~ms 단위지만 네트워크 에러 발생 시 재시도 비용 큼. AbortSignal timeout 60s로 여유
- **청크 INSERT 후 FTS/벡터 실패 시 데이터 정합성**: 트랜잭션이 각 단계별로 분리. INSERT 청크는 성공했는데 벡터 업로드 실패하면 **청크는 있지만 벡터 없음**. 재임베딩 시 전체 삭제로 회복. 중간 상태 노출은 API에서 `chunks_vec JOIN`이 NULL이면 검색에서 누락 정도로 처리. 큰 문제 아님
- **메모리**: 수만 청크 문서는 embed-queue.ts가 전부 메모리에 올릴 수 있음. 청킹 결과를 **파일로 임시 저장하거나** 배치 스트리밍 설계 필요. M2 기준 문서 크기(200페이지) 가정 시 청크 ~500~1000개 → 메모리 수용 가능
- **tokenize 성능**: 섹션마다 사이드카 HTTP 호출. 수십 섹션 문서면 수 초. OK. 더 빨라야 하면 청크 토큰 수만 남기고 본문 분할은 문자 기반으로
- **FTS5 BM25 품질**: kiwipiepy 결과를 공백 join해 저장. 기본 FTS5 tokenizer(`unicode61`)는 언어 무관 공백/구두점 기준. 한국어 쿼리도 사이드카로 동일 처리하면 매칭 일관. 단 복합명사 세분화로 too-specific 이슈는 M3에서 튜닝
- **document_chunks `__id`**: TS 안에서 임시 필드 사용. 빌드 시 타입 에러 우려 — `const chunkIds = new Map()` 식으로 분리하여 타입 안전 유지
- **embed 자동 인큐가 parse 재시도와 충돌**: parse 실패 후 재시도 성공 시 embed가 두 번 인큐될 수 있음. `enqueueEmbedJob`에 "이미 running/queued 존재하면 skip" 가드 추가
- **worker 루프 CPU**: 빈 상태에서 2초마다 2쿼리. 수용 가능. polling 부하 늘어나면 이벤트 기반으로 전환(M3 이후)

## Scope boundary

이 Task에서 **수정 금지**:
- `packages/db/src/schema.ts` (Task 01)
- `packages/db/src/vec.ts`, `fts.ts`, `client.ts` (Task 02)
- `sidecar/py/**` (Task 03)
- `apps/web/**` (Task 07)
- `apps/server/src/auth/**`, `documents/**`(업로드 외 Task 03 이미 완료) — embed 훅은 parse 워커 성공 직후이므로 documents 수정 불필요
- `apps/server/src/parsing/__tests__/**`의 기존 테스트 — 구조 변경 금지, 추가만
- `scripts/**`, `INSTALL.md`

이 Task가 건드리는 영역: `apps/server/src/chunking/**`, `embedding/**`, `jobs/embed-queue.ts`, `jobs/worker.ts`의 tick/runParse/runEmbed, `jobs/queue.ts`의 `markSucceeded`에 enqueueEmbed 훅 한 줄 또는 worker에서 직접 호출, `sidecar/client.ts`에 함수 2개 추가, `parsing/routes.ts`에 엔드포인트 2개 추가, `env.ts`에 env 4개, `index.ts`에 reenqueueStuckEmbed 호출, `packages/shared/src/chunks.ts`(신규).
