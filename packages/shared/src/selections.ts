import { z } from 'zod';

export const RectSchema = z.object({
  x0: z.number(),
  y0: z.number(),
  x1: z.number(),
  y1: z.number(),
});
export type Rect = z.infer<typeof RectSchema>;

export const CreateSelectionRequestSchema = z.object({
  page: z.number().int().min(1),
  rects: z.array(RectSchema).min(1).max(32),
  selectedText: z.string().min(1).max(5000),
});
export type CreateSelectionRequest = z.infer<typeof CreateSelectionRequestSchema>;

export const SelectionSchema = z.object({
  id: z.string(),
  documentId: z.string(),
  userId: z.string(),
  page: z.number().int(),
  rects: z.array(RectSchema),
  selectedText: z.string(),
  blockId: z.string().nullable(),
  createdAt: z.number(),
});
export type Selection = z.infer<typeof SelectionSchema>;
