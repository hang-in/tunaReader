import { z } from 'zod';

export const SearchRequest = z.object({
  query: z.string().min(1).max(500),
  topK: z.number().int().min(1).max(50).default(10),
  weights: z
    .object({
      bm25: z.number().min(0).max(1).default(0.5),
      vec: z.number().min(0).max(1).default(0.5),
    })
    .default({ bm25: 0.5, vec: 0.5 }),
  rrfK: z.number().int().min(1).max(200).optional(),
});
export type SearchRequest = z.infer<typeof SearchRequest>;

export const SearchHit = z.object({
  chunkId: z.string(),
  score: z.number(),
  pageStart: z.number().int(),
  pageEnd: z.number().int(),
  sectionPath: z.string(),
  textPreview: z.string(),
  blockIds: z.array(z.string()),
  bm25Rank: z.number().int().nullable(),
  vecRank: z.number().int().nullable(),
});
export type SearchHit = z.infer<typeof SearchHit>;

export const SearchResponse = z.object({
  items: z.array(SearchHit),
  took: z.object({
    tokenizeMs: z.number(),
    embedMs: z.number(),
    ftsMs: z.number(),
    vecMs: z.number(),
    fuseMs: z.number(),
    totalMs: z.number(),
  }),
});
export type SearchResponse = z.infer<typeof SearchResponse>;
