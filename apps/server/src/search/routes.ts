import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { SearchRequest } from '@tunareader/shared';
import { db } from '../db.js';
import { logger } from '../logger.js';
import { requireAuth } from '../auth/middleware.js';
import { getDocument } from '../documents/service.js';
import { getLatestEmbedJob } from '../jobs/embed-queue.js';
import { hybridSearch } from './service.js';

export const searchRoutes = new Hono();

searchRoutes.use('*', requireAuth);

searchRoutes.post('/:id/search', zValidator('json', SearchRequest), async (c) => {
  const user = c.get('user' as never) as { id: string };
  const doc = getDocument(user.id, c.req.param('id'));
  if (!doc) return c.json({ error: 'not_found' }, 404);
  if (doc.status !== 'parsed') return c.json({ error: 'not_parsed' }, 409);

  const embedJob = getLatestEmbedJob(db, doc.id);
  if (!embedJob || embedJob.status !== 'succeeded') {
    return c.json({ error: 'not_embedded' }, 409);
  }

  const body = c.req.valid('json');
  try {
    const result = await hybridSearch(db, doc.id, body);
    return c.json(result);
  } catch (err) {
    logger.error({ err, documentId: doc.id }, 'search failed');
    return c.json({ error: 'search_failed' }, 500);
  }
});
