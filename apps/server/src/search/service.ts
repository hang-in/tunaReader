import type { Db } from '@tunareader/db';
import { searchFts, searchVector } from '@tunareader/db';
import type { SearchRequest, SearchResponse, SearchHit } from '@tunareader/shared';
import { sidecarTokenize, sidecarEmbed } from '../sidecar/client.js';
import { rrf } from './rrf.js';
import { env } from '../env.js';

async function timed<T>(fn: () => Promise<T>): Promise<{ result: T; ms: number }> {
  const t = performance.now();
  const result = await fn();
  return { result, ms: performance.now() - t };
}

export async function hybridSearch(
  db: Db,
  documentId: string,
  req: SearchRequest,
): Promise<SearchResponse> {
  const t0 = performance.now();

  const [tokenRes, embedRes] = await Promise.all([
    timed(() => sidecarTokenize(req.query)),
    timed(() => sidecarEmbed([req.query])),
  ]);
  const tokens = tokenRes.result;
  const queryVec = embedRes.result.vectors[0];

  const overSample = Math.min(req.topK * 3, 150);
  const [ftsRes, vecRes] = await Promise.all([
    timed(() => Promise.resolve(searchFts(db.raw, tokens, documentId, overSample))),
    timed(() => Promise.resolve(searchVector(db.raw, queryVec, documentId, overSample))),
  ]);

  const fuseStart = performance.now();
  const bm25Ranked = ftsRes.result.map((h, i) => ({ chunkId: h.chunkId, rank: i + 1 }));
  const vecRanked = vecRes.result.map((h, i) => ({ chunkId: h.chunkId, rank: i + 1 }));
  const merged = rrf(
    [
      { list: bm25Ranked, weight: req.weights.bm25 },
      { list: vecRanked, weight: req.weights.vec },
    ],
    req.rrfK ?? env.SEARCH_RRF_K,
    req.topK,
  );
  const fuseMs = performance.now() - fuseStart;

  const ids = merged.map((m) => m.chunkId);
  const chunks =
    ids.length === 0
      ? []
      : (db.raw
          .prepare(
            `SELECT id, page_start, page_end, section_path, text, block_ids_json
             FROM document_chunks WHERE id IN (${ids.map(() => '?').join(',')})`,
          )
          .all(...ids) as {
          id: string;
          page_start: number;
          page_end: number;
          section_path: string;
          text: string;
          block_ids_json: string;
        }[]);

  const byId = new Map(chunks.map((c) => [c.id, c]));
  const items: SearchHit[] = [];
  for (const m of merged) {
    const c = byId.get(m.chunkId);
    if (!c) continue;
    items.push({
      chunkId: m.chunkId,
      score: m.score,
      pageStart: c.page_start,
      pageEnd: c.page_end,
      sectionPath: c.section_path,
      textPreview: c.text.slice(0, 200),
      blockIds: JSON.parse(c.block_ids_json) as string[],
      bm25Rank: m.bm25Rank,
      vecRank: m.vecRank,
    });
  }

  return {
    items,
    took: {
      tokenizeMs: tokenRes.ms,
      embedMs: embedRes.ms,
      ftsMs: ftsRes.ms,
      vecMs: vecRes.ms,
      fuseMs,
      totalMs: performance.now() - t0,
    },
  };
}
