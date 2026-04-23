import { describe, it, expect } from 'vitest';
import { rrf } from '../rrf.js';

describe('rrf', () => {
  it('동일 청크가 BM25·벡터 모두 1위 → 두 기여 합산으로 최고 점수', () => {
    const bm25 = [{ chunkId: 'c1', rank: 1 }, { chunkId: 'c2', rank: 2 }];
    const vec = [{ chunkId: 'c1', rank: 1 }, { chunkId: 'c3', rank: 2 }];
    const results = rrf(
      [{ list: bm25, weight: 0.5 }, { list: vec, weight: 0.5 }],
      60, 10,
    );
    expect(results[0].chunkId).toBe('c1');
    expect(results[0].score).toBeGreaterThan(results[1].score);
    expect(results[0].bm25Rank).toBe(1);
    expect(results[0].vecRank).toBe(1);
  });

  it('한쪽에만 있는 청크 → 해당 축 점수만 갖고 양쪽에 있는 청크보다 낮음', () => {
    const bm25 = [{ chunkId: 'shared', rank: 1 }, { chunkId: 'bm25only', rank: 2 }];
    const vec = [{ chunkId: 'shared', rank: 1 }];
    const results = rrf(
      [{ list: bm25, weight: 0.5 }, { list: vec, weight: 0.5 }],
      60, 10,
    );
    const sharedScore = results.find((r) => r.chunkId === 'shared')!.score;
    const bm25onlyScore = results.find((r) => r.chunkId === 'bm25only')!.score;
    expect(sharedScore).toBeGreaterThan(bm25onlyScore);
    expect(results.find((r) => r.chunkId === 'bm25only')!.vecRank).toBeNull();
  });

  it('weights 불균형(bm25=1, vec=0) → BM25 순위만 반영', () => {
    const bm25 = [{ chunkId: 'b1', rank: 1 }, { chunkId: 'b2', rank: 2 }];
    const vec = [{ chunkId: 'v1', rank: 1 }, { chunkId: 'b2', rank: 2 }];
    const results = rrf(
      [{ list: bm25, weight: 1 }, { list: vec, weight: 0 }],
      60, 10,
    );
    // b1은 bm25에서 1위, vec에 없음 → 순수 bm25 기여
    // v1은 vec에서 1위지만 weight=0 → 기여 없음
    const b1 = results.find((r) => r.chunkId === 'b1')!;
    const v1 = results.find((r) => r.chunkId === 'v1');
    expect(b1.score).toBeGreaterThan(0);
    expect(v1?.score ?? 0).toBe(0);
  });
});
