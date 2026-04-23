import { z } from 'zod';

export const EmbedJobStatus = z.enum(['queued', 'processing', 'succeeded', 'failed', 'canceled']);
export type EmbedJobStatus = z.infer<typeof EmbedJobStatus>;

export const EmbedStatusResponse = z.object({
  latest: z
    .object({
      status: EmbedJobStatus,
      attempts: z.number().int(),
      lastError: z.string().nullable().optional(),
      startedAt: z.number().nullable().optional(),
      finishedAt: z.number().nullable().optional(),
    })
    .nullable(),
  chunksCount: z.number().int(),
});
export type EmbedStatusResponse = z.infer<typeof EmbedStatusResponse>;
