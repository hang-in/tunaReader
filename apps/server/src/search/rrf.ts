interface RankedItem {
  chunkId: string;
  rank: number;
}

interface RrfResult {
  chunkId: string;
  score: number;
  bm25Rank: number | null;
  vecRank: number | null;
}

export function rrf(
  lists: { list: RankedItem[]; weight: number }[],
  k: number,
  topK: number,
): RrfResult[] {
  const scores = new Map<string, number>();
  const bm25Ranks = new Map<string, number | null>();
  const vecRanks = new Map<string, number | null>();

  const [bm25List, vecList] = [lists[0]?.list ?? [], lists[1]?.list ?? []];
  const [bm25Weight, vecWeight] = [lists[0]?.weight ?? 0.5, lists[1]?.weight ?? 0.5];

  for (const { chunkId, rank } of bm25List) {
    scores.set(chunkId, (scores.get(chunkId) ?? 0) + bm25Weight / (k + rank));
    bm25Ranks.set(chunkId, rank);
  }
  for (const { chunkId, rank } of vecList) {
    scores.set(chunkId, (scores.get(chunkId) ?? 0) + vecWeight / (k + rank));
    vecRanks.set(chunkId, rank);
  }

  return Array.from(scores.entries())
    .map(([chunkId, score]) => ({
      chunkId,
      score,
      bm25Rank: bm25Ranks.get(chunkId) ?? null,
      vecRank: vecRanks.get(chunkId) ?? null,
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}
