import { z } from 'zod';

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
export const ALLOWED_MIME = ['application/pdf'] as const;

export const DocumentSchema = z.object({
  id: z.string(),
  userId: z.string(),
  originalFilename: z.string(),
  byteSize: z.number(),
  sha256: z.string(),
  storedPath: z.string(),
  status: z.enum(['uploaded', 'parsing', 'parsed', 'failed']),
  createdAt: z.number(),
});

export const DocumentListResponse = z.object({
  items: z.array(DocumentSchema),
  nextCursor: z.string().optional(),
});

export type Document = z.infer<typeof DocumentSchema>;
export type DocumentListResponse = z.infer<typeof DocumentListResponse>;

export const DuplicateResponse = z.object({
  error: z.literal('duplicate'),
  existing: z.object({
    id: z.string(),
    originalFilename: z.string(),
    createdAt: z.number().int(),
  }),
});
export type DuplicateResponse = z.infer<typeof DuplicateResponse>;
