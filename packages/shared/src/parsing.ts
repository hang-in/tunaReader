import { z } from 'zod';

export const ParseJobStatusSchema = z.enum([
  'queued',
  'processing',
  'succeeded',
  'failed',
  'canceled',
]);
export type ParseJobStatus = z.infer<typeof ParseJobStatusSchema>;

export const DocumentBlockSchema = z.object({
  id: z.string(),
  page: z.number().int().positive(),
  blockType: z.enum(['text', 'heading', 'table', 'figure', 'equation', 'list', 'code', 'caption', 'other']),
  bbox: z.object({
    x0: z.number(),
    y0: z.number(),
    x1: z.number(),
    y1: z.number(),
  }),
  mdOffsetStart: z.number().int(),
  mdOffsetEnd: z.number().int(),
  headingLevel: z.number().int().min(1).max(6).nullable(),
  textPreview: z.string(),
});
export type DocumentBlock = z.infer<typeof DocumentBlockSchema>;

export const ParseStatusResponseSchema = z.object({
  documentStatus: z.enum(['uploaded', 'parsing', 'parsed', 'failed']),
  job: z
    .object({
      status: ParseJobStatusSchema,
      attempts: z.number().int(),
      lastError: z.string().optional(),
      startedAt: z.number().optional(),
      finishedAt: z.number().optional(),
    })
    .nullable(),
});
export type ParseStatusResponse = z.infer<typeof ParseStatusResponseSchema>;
