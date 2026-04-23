---
plan: tunareader-m2
task: 06
title: 하이브리드 검색 API + 쿼리 확장
depends_on: [01, 02, 04]
parallel_group: C
---

# Task 06 — 하이브리드 검색 API + 쿼리 확장

## Changed files

**새 파일**:
- `apps/server/src/search/routes.ts` — `POST /api/documents/:id/search`
- `apps/server/src/search/service.ts` — 하이브리드 검색 오케스트레이션
- `apps/server/src/search/rrf.ts` — RRF 병합
- `apps/server/src/search/__tests__/rrf.spec.ts` — RRF 유닛
- `apps/server/src/search/__tests__/search.spec.ts` — 엔드포인트 테스트
- `packages/shared/src/search.ts` — 요청/응답 zod 스키마

**수정**:
- `apps/server/src/app.ts` — `app.route('/api/documents', searchRoutes)` 추가
- `apps/server/src/env.ts` — env 추가: `SEARCH_RRF_K`
- `packages/shared/src/index.ts` — export 추가

## Change description

### A. 요청/응답 스키마 (`packages/shared/src/search.ts`)

```ts
export const SearchRequest = z.object({
  query: z.string().min(1).max(500),
  topK: z.number().int().min(1).max(50).default(10),
  weights: z.object({
    bm25: z.number().min(0).max(1).default(0.5),
    vec: z.number().min(0).max(1).default(0.5),
  }).default({ bm25: 0.5, vec: 0.5 }),
  rrfK: z.number().int().min(1).max(200).default(60),
});

export const SearchHit = z.object({
  chunkId: z.string(),
  score: z.number(),
  pageStart: z.number().int(),
  pageEnd: z.number().int(),
  sectionPath: z.string(),
  textPreview: z.string(),  // 200자 상한
  blockIds: z.array(z.string()),
  // 디버깅용 (선택)
  bm25Rank: z.number().int().nullable(),
  vecRank: z.number().int().nullable(),
});

export const SearchResponse = z.object({
  items: z.array(SearchHit),
  took: z.object({ tokenizeMs: z.number(), embedMs: z.number(), ftsMs: z.number(), vecMs: z.number(), fuseMs: z.number(), totalMs: z.number() }),
});
```

### B. RRF (`rrf.ts`)

```ts
interface RankedList { chunkId: string; rank: number; }

export function rrf(
  lists: { list: RankedList[]; weight: number }[],
  k: number,
  topK: number
): { chunkId: string; score: number; ranks: Record<number, number | null> }[] {
  const score = new Map<string, number>();
  const ranks: Map<string, (number | null)[]> = new Map();
  const N = lists.length;

  lists.forEach(({ list, weight }, idx) => {
    list.forEach(({ chunkId, rank }) => {
      const contrib = weight / (k + rank);
      score.set(chunkId, (score.get(chunkId) ?? 0) + contrib);
      if (!ranks.has(chunkId)) ranks.set(chunkId, new Array(N).fill(null));
      ranks.get(chunkId)![idx] = rank;
    });
  });

  return Array.from(score.entries())
    .map(([chunkId, s]) => ({ chunkId, score: s, ranks: Object.fromEntries((ranks.get(chunkId) ?? []).map((r, i) => [i, r])) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}
```

`rank`는 **1-based**(첫 번째 결과 = 1). BM25 원시 점수는 낮을수록 좋으므로 정렬된 순위만 사용. 벡터 검색은 distance 오름차순 순위.

### C. 서비스 (`service.ts`)

```ts
export async function hybridSearch(db, documentId: string, req: SearchRequest): Promise<SearchResponse> {
  const t0 = performance.now();

  // 1) tokenize + embed 병렬
  const [tokenRes, embedRes] = await Promise.all([
    timed(() => sidecarTokenize(req.query)),
    timed(() => sidecarEmbed([req.query])),
  ]);
  const tokens = tokenRes.result;
  const queryVec = embedRes.result.vectors[0];
  const vecDim = embedRes.result.dim;

  // 2) BM25 + 벡터 병렬 (초대규모 아니므로 3× topK 넉넉히)
  const overSample = Math.min(req.topK * 3, 150);
  const [bmRes, vecRes] = await Promise.all([
    timed(() => searchFts(db, tokens, documentId, overSample)),
    timed(() => searchVector(db, queryVec, documentId, overSample)),
  ]);

  // 3) RRF 병합
  const bmRanked = bmRes.result.map((h, i) => ({ chunkId: h.chunkId, rank: i + 1 }));
  const vecRanked = vecRes.result.map((h, i) => ({ chunkId: h.chunkId, rank: i + 1 }));
  const fuseStart = performance.now();
  const merged = rrf(
    [{ list: bmRanked, weight: req.weights.bm25 }, { list: vecRanked, weight: req.weights.vec }],
    req.rrfK,
    req.topK
  );
  const fuseMs = performance.now() - fuseStart;

  // 4) document_chunks 조인 + hydrate
  const ids = merged.map(m => m.chunkId);
  const chunks = ids.length === 0 ? [] :
    db.prepare(`SELECT id, page_start, page_end, section_path, text, block_ids_json
                FROM document_chunks WHERE id IN (${ids.map(()=>'?').join(',')})`).all(...ids);
  const byId = new Map(chunks.map(c => [c.id, c]));

  const items = merged.map(m => {
    const c = byId.get(m.chunkId);
    if (!c) return null;
    return {
      chunkId: m.chunkId,
      score: m.score,
      pageStart: c.page_start,
      pageEnd: c.page_end,
      sectionPath: c.section_path,
      textPreview: c.text.slice(0, 200),
      blockIds: JSON.parse(c.block_ids_json),
      bm25Rank: m.ranks[0],
      vecRank: m.ranks[1],
    };
  }).filter(Boolean);

  return {
    items,
    took: {
      tokenizeMs: tokenRes.ms,
      embedMs: embedRes.ms,
      ftsMs: bmRes.ms,
      vecMs: vecRes.ms,
      fuseMs,
      totalMs: performance.now() - t0,
    },
  };
}

function timed<T>(fn: () => Promise<T>) {
  return (async () => {
    const t = performance.now();
    const result = await fn();
    return { result, ms: performance.now() - t };
  })();
}
```

### D. 엔드포인트 (`routes.ts`)

```ts
import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { SearchRequest } from '@tunareader/shared';
import { requireAuth } from '../auth/middleware.js';
import { hybridSearch } from './service.js';

export const searchRoutes = new Hono();
searchRoutes.use('*', requireAuth);

searchRoutes.post('/:id/search', zValidator('json', SearchRequest), async (c) => {
  const user = c.get('user');
  const id = c.req.param('id');
  const doc = getDocument(db, id);
  if (!doc || doc.user_id !== user.id) return c.json({ error: 'not_found' }, 404);
  if (doc.status !== 'parsed') return c.json({ error: 'not_parsed' }, 409);
  const embedJob = getLatestEmbedJob(db, id);
  if (!embedJob || embedJob.status !== 'succeeded') return c.json({ error: 'not_embedded' }, 409);

  const body = c.req.valid('json');
  try {
    const result = await hybridSearch(db, id, body);
    return c.json(result);
  } catch (err) {
    logger.error({ err, id }, 'search failed');
    return c.json({ error: 'search_failed' }, 500);
  }
});
```

경로 충돌: `app.route('/api/documents', searchRoutes)` — 기존 `documents/routes.ts`, `parsing/routes.ts`, `selections/routes.ts`와 같은 prefix. Hono는 같은 prefix에 여러 서브앱 마운트 허용(경로 중복은 피해야 함). `/search`는 새 경로이므로 안전.

### E. 쿼리 확장 (플레이스홀더)

M2에서는 **단순 원본 사용**. 인프라만 마련:

```ts
// service.ts
function expandQuery(raw: string): string[] {
  // M2: identity. M3 이후: 동의어, 약어 전개, 형태소 변이 등
  return [raw];
}
```

M3 이후 사이드카 `/expand` 또는 사전 기반으로 확장 예정. 본 Task에서는 사용하지 않음.

### F. 테스트

**`rrf.spec.ts`** (3건):
1. 동일 문서가 BM25·벡터 모두 1위 → 최고 점수
2. 한쪽에만 있는 문서 → 해당 축 점수만
3. weights 불균형(bm25=1, vec=0) → BM25 결과만 반영

**`search.spec.ts`** (3건):
1. parsed + embedded 문서 → 200 + items 구조
2. not_parsed → 409
3. 존재하지 않는 문서 → 404

사이드카 `sidecarTokenize`, `sidecarEmbed`, `searchFts`, `searchVector`는 vi.mock.

## Dependencies

- **선행 Task**: Task 01 (document_chunks), Task 02 (vec/fts helpers), Task 04 (embed 완료 상태 문서)
- **npm 패키지**: `@hono/zod-validator@^0.4` (이미 M0/M1에 있을 수 있음 — 확인 후 중복 추가 회피)

## Verification

```bash
# 1) 타입 체크
pnpm --filter @tunareader/server typecheck

# 2) 단위 테스트
pnpm --filter @tunareader/server test
# 기대: rrf.spec(3+), search.spec(3+) passed + 기존 전부 passed

# 3) 수동 E2E (파싱 + 임베딩 완료된 문서 필요)
DOC=$(curl -s -b cookie.txt http://localhost:3001/api/documents | jq -r '.items[0].id')
# 상태 확인
curl -s -b cookie.txt http://localhost:3001/api/documents/$DOC/parse-status | jq .documentStatus
curl -s -b cookie.txt http://localhost:3001/api/documents/$DOC/embed-status | jq '.latest.status'
# 기대: parsed / succeeded

# 3-1) 검색
curl -s -X POST -b cookie.txt http://localhost:3001/api/documents/$DOC/search \
  -H 'content-type: application/json' \
  -d '{"query":"매출"}' | jq '{count: .items | length, took: .took.totalMs}'
# 기대: count >= 1, took < 2000 (로컬 기준)

# 3-2) 결과 상세
curl -s -X POST -b cookie.txt http://localhost:3001/api/documents/$DOC/search \
  -H 'content-type: application/json' \
  -d '{"query":"현금흐름","topK":5}' | jq '.items[0] | {page: .pageStart, section: .sectionPath, preview: .textPreview}'
# 기대: 의미 있는 섹션·페이지 출력

# 3-3) not_parsed 케이스 (status 수동 변경으로 시뮬)
sqlite3 data/tunareader.db "UPDATE documents SET status='uploaded' WHERE id='$DOC';"
curl -s -o /dev/null -w "%{http_code}\n" -X POST -b cookie.txt http://localhost:3001/api/documents/$DOC/search -H 'content-type: application/json' -d '{"query":"x"}'
# 기대: 409
# 원복
sqlite3 data/tunareader.db "UPDATE documents SET status='parsed' WHERE id='$DOC';"

# 3-4) 404
curl -s -o /dev/null -w "%{http_code}\n" -X POST -b cookie.txt http://localhost:3001/api/documents/nonexistent/search -H 'content-type: application/json' -d '{"query":"x"}'
# 기대: 404
```

## Risks

- **RRF 정렬 결과 변동성**: BM25 rank와 벡터 rank가 모두 없는 문서는 제외. 한쪽만 있으면 점수 편향. weights로 튜닝 가능하지만 기본 0.5/0.5에서 감이 이상하면 recommendation으로 기록
- **sqlite-vec LIMIT 동작**: `ORDER BY distance ASC LIMIT ?`가 sqlite-vec 버전에 따라 `WHERE embedding MATCH vec_search(?, k=?)` 문법을 요구할 수 있음 → 실제 구현 시 sqlite-vec 문법 확인 후 Task 02의 `searchVector`와 함께 조정
- **FTS5 `MATCH` 파싱**: 공백 구분 토큰은 기본 OR 매칭. 복수 토큰 검색어면 결과 폭증 가능. 기본 허용. M3에서 `"phrase" OR token` 등 고급 구문 도입 검토
- **빈 쿼리·너무 긴 쿼리**: zod 500자 상한. 공백만도 거절(`.min(1)` + trim 추가 권장)
- **성능**: 단일 문서 5000 청크 기준 FTS+벡터 각 ~수 ms. 사이드카 round-trip 토큰화·임베딩이 가장 느림(수십~수백 ms). 동시 접속 많아지면 사이드카 큐가 병목 — Monitor 가능하도록 took 계측 포함
- **검색 결과 소유권**: `document_chunks` 조회는 `documentId` 스코프로만. 소유자 검증은 route 레벨에서 완료. chunk는 기본 문서 소유자만
- **RRF `k` 튜닝**: 기본 60은 학계 표준. M3에서 re-ranker 추가 시 k 조정 예정
- **embedding 완료 체크**: `getLatestEmbedJob`은 Task 04에 추가한 함수 — 본 Task에서 import. 없으면 Task 04 완료 의존 재확인

## Scope boundary

이 Task에서 **수정 금지**:
- `packages/db/**` (Task 01, 02 확정)
- `sidecar/py/**` (Task 03)
- `apps/web/**` (Task 07)
- `apps/server/src/auth/**`, `documents/**`, `parsing/**`, `selections/**`
- `apps/server/src/chunking/**`, `embedding/**`, `jobs/**` (Task 04, 05)
- `apps/server/src/env.ts`의 기존 항목 — SEARCH_RRF_K 추가만

이 Task가 건드리는 영역: `apps/server/src/search/**`(신규 전부), `apps/server/src/app.ts`에 라우트 1줄, `apps/server/src/env.ts`에 env 1개 추가, `packages/shared/src/search.ts`(신규) + `index.ts` export.
