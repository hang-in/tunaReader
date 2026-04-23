import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { db } from '../db.js';
import { requireAuth } from '../auth/middleware.js';
import { getDocument } from '../documents/service.js';
import { createSelection, listSelections, deleteSelection } from './service.js';

export const selectionsRoutes = new Hono();

selectionsRoutes.use('*', requireAuth);

const createSchema = z.object({
  page: z.number().int().min(1),
  rects: z
    .array(
      z.object({
        x0: z.number(),
        y0: z.number(),
        x1: z.number(),
        y1: z.number(),
      }).refine((r) => r.x0 < r.x1 && r.y0 < r.y1, { message: 'invalid rect coordinates' }),
    )
    .min(1)
    .max(32),
  selectedText: z.string().min(1).max(5000),
});

// POST /:id/selections
selectionsRoutes.post('/:id/selections', zValidator('json', createSchema), (c) => {
  const user = c.get('user' as never) as { id: string };
  const doc = getDocument(user.id, c.req.param('id'));
  if (!doc) return c.json({ error: 'not_found' }, 404);

  const { page, rects, selectedText } = c.req.valid('json');
  const sel = createSelection(db, {
    documentId: doc.id,
    userId: user.id,
    page,
    rects,
    selectedText,
    docStatus: doc.status,
  });

  return c.json(
    {
      id: sel.id,
      page: sel.page,
      rects: sel.rects,
      selectedText: sel.selectedText,
      blockId: sel.blockId,
      createdAt: sel.createdAt,
    },
    201,
  );
});

// GET /:id/selections
selectionsRoutes.get('/:id/selections', (c) => {
  const user = c.get('user' as never) as { id: string };
  const doc = getDocument(user.id, c.req.param('id'));
  if (!doc) return c.json({ error: 'not_found' }, 404);

  const pageParam = c.req.query('page');
  const page = pageParam ? parseInt(pageParam, 10) : undefined;
  const items = listSelections(db, doc.id, user.id, page);
  return c.json({ items });
});

// DELETE /:id/selections/:selId
selectionsRoutes.delete('/:id/selections/:selId', (c) => {
  const user = c.get('user' as never) as { id: string };
  const doc = getDocument(user.id, c.req.param('id'));
  if (!doc) return c.json({ error: 'not_found' }, 404);

  const deleted = deleteSelection(db, c.req.param('selId'), user.id);
  if (!deleted) return c.json({ error: 'not_found' }, 404);
  return new Response(null, { status: 204 });
});
