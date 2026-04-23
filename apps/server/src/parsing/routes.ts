import { Hono } from 'hono';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { eq, and, count } from 'drizzle-orm';
import { documentBlocks, documentChunks, deleteVectorsByDoc, deleteFtsByDoc } from '@tunareader/db';
import { db } from '../db.js';
import { env } from '../env.js';
import { logger } from '../logger.js';
import { requireAuth } from '../auth/middleware.js';
import { getDocument } from '../documents/service.js';
import {
  enqueueParseJob,
  getParseStatus,
  updateDocumentStatus,
} from '../jobs/queue.js';
import {
  enqueueEmbedJob,
  getLatestEmbedJob,
} from '../jobs/embed-queue.js';

export const parsingRoutes = new Hono();

parsingRoutes.use('*', requireAuth);

// POST /:id/parse — enqueue or re-enqueue
parsingRoutes.post('/:id/parse', (c) => {
  const user = c.get('user' as never) as { id: string };
  const doc = getDocument(user.id, c.req.param('id'));
  if (!doc) return c.json({ error: 'not_found' }, 404);

  const jobStatus = getParseStatus(db, doc.id);
  if (jobStatus && (jobStatus.status === 'queued' || jobStatus.status === 'processing')) {
    return c.json({ error: 'already_queued' }, 409);
  }

  // Re-enqueue: update doc status back to uploaded
  if (doc.status === 'parsed' || doc.status === 'failed') {
    updateDocumentStatus(db, doc.id, 'uploaded');
  }

  const { jobId } = enqueueParseJob(db, { documentId: doc.id });
  logger.info({ jobId, documentId: doc.id }, 'parse job enqueued (manual)');
  return c.json({ ok: true, jobId });
});

// GET /:id/parse-status
parsingRoutes.get('/:id/parse-status', (c) => {
  const user = c.get('user' as never) as { id: string };
  const doc = getDocument(user.id, c.req.param('id'));
  if (!doc) return c.json({ error: 'not_found' }, 404);

  const jobStatus = getParseStatus(db, doc.id);
  return c.json({
    documentStatus: doc.status,
    job: jobStatus
      ? {
          status: jobStatus.status,
          attempts: jobStatus.attempts,
          lastError: jobStatus.lastError,
          startedAt: jobStatus.startedAt,
          finishedAt: jobStatus.finishedAt,
        }
      : null,
  });
});

// GET /:id/markdown
parsingRoutes.get('/:id/markdown', async (c) => {
  const user = c.get('user' as never) as { id: string };
  const doc = getDocument(user.id, c.req.param('id'));
  if (!doc) return c.json({ error: 'not_found' }, 404);
  if (doc.status !== 'parsed') return c.json({ error: 'not_parsed' }, 404);

  const mdPath = path.join(env.DATA_DIR, 'pdfs', doc.userId, doc.id, 'parsed', 'markdown.md');
  try {
    const fileStats = await stat(mdPath);
    const stream = createReadStream(mdPath);
    return new Response(stream as unknown as ReadableStream, {
      headers: {
        'content-type': 'text/markdown; charset=utf-8',
        'content-length': String(fileStats.size),
      },
    });
  } catch {
    return c.json({ error: 'markdown_not_found' }, 404);
  }
});

// GET /:id/blocks
parsingRoutes.get('/:id/blocks', (c) => {
  const user = c.get('user' as never) as { id: string };
  const doc = getDocument(user.id, c.req.param('id'));
  if (!doc) return c.json({ error: 'not_found' }, 404);
  if (doc.status !== 'parsed') return c.json({ error: 'not_parsed' }, 409);

  const pageParam = c.req.query('page');
  const typeParam = c.req.query('type');

  let query = db.select().from(documentBlocks).where(eq(documentBlocks.documentId, doc.id));

  const rows = query.all();
  const filtered = rows.filter((b) => {
    if (pageParam && b.page !== parseInt(pageParam, 10)) return false;
    if (typeParam && b.blockType !== typeParam) return false;
    return true;
  });

  const items = filtered.map((b) => ({
    id: b.id,
    page: b.page,
    blockType: b.blockType,
    bbox: JSON.parse(b.bboxJson) as { x0: number; y0: number; x1: number; y1: number },
    mdOffsetStart: b.mdOffsetStart,
    mdOffsetEnd: b.mdOffsetEnd,
    headingLevel: b.headingLevel ?? null,
    textPreview: b.textPreview ?? '',
  }));

  return c.json({ items });
});

// GET /:id/attachments/:name
parsingRoutes.get('/:id/attachments/:name', async (c) => {
  const user = c.get('user' as never) as { id: string };
  const doc = getDocument(user.id, c.req.param('id'));
  if (!doc) return c.json({ error: 'not_found' }, 404);

  const name = c.req.param('name');
  // Reject path traversal
  if (name.includes('..') || name.includes('/') || name.includes('\\')) {
    return c.json({ error: 'invalid_name' }, 400);
  }

  const basePath = path.resolve(env.DATA_DIR, 'pdfs', doc.userId, doc.id, 'parsed', 'attachments');
  const filePath = path.resolve(basePath, name);
  // Ensure resolved path is within basePath
  if (!filePath.startsWith(basePath + path.sep) && filePath !== basePath) {
    return c.json({ error: 'invalid_name' }, 400);
  }

  try {
    const fileStats = await stat(filePath);
    const stream = createReadStream(filePath);
    const ext = path.extname(name).toLowerCase();
    const contentType = ext === '.png' ? 'image/png' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'application/octet-stream';
    return new Response(stream as unknown as ReadableStream, {
      headers: {
        'content-type': contentType,
        'content-length': String(fileStats.size),
      },
    });
  } catch {
    return c.json({ error: 'not_found' }, 404);
  }
});

// GET /:id/embed-status
parsingRoutes.get('/:id/embed-status', (c) => {
  const user = c.get('user' as never) as { id: string };
  const doc = getDocument(user.id, c.req.param('id'));
  if (!doc) return c.json({ error: 'not_found' }, 404);

  const latest = getLatestEmbedJob(db, doc.id);
  const rows = db
    .select({ total: count() })
    .from(documentChunks)
    .where(eq(documentChunks.documentId, doc.id))
    .all();
  const chunksCount = rows[0]?.total ?? 0;

  return c.json({
    latest: latest
      ? {
          status: latest.status,
          attempts: latest.attempts,
          lastError: latest.lastError ?? undefined,
          startedAt: latest.startedAt ?? undefined,
          finishedAt: latest.finishedAt ?? undefined,
        }
      : null,
    chunksCount,
  });
});

// POST /:id/reembed
parsingRoutes.post('/:id/reembed', (c) => {
  const user = c.get('user' as never) as { id: string };
  const doc = getDocument(user.id, c.req.param('id'));
  if (!doc) return c.json({ error: 'not_found' }, 404);
  if (doc.status !== 'parsed') return c.json({ error: 'not_parsed' }, 409);

  const latest = getLatestEmbedJob(db, doc.id);
  if (latest && (latest.status === 'queued' || latest.status === 'processing')) {
    return c.json({ error: 'already_queued' }, 409);
  }

  deleteVectorsByDoc(db.raw, doc.id);
  deleteFtsByDoc(db.raw, doc.id);
  db.delete(documentChunks).where(eq(documentChunks.documentId, doc.id)).run();

  const result = enqueueEmbedJob(db, { documentId: doc.id });
  if (!result) return c.json({ error: 'already_queued' }, 409);

  logger.info({ jobId: result.jobId, documentId: doc.id }, 'reembed enqueued');
  return c.json({ ok: true, jobId: result.jobId });
});
