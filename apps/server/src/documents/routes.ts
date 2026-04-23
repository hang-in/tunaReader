import { Hono } from 'hono';
import { requireAuth } from '../auth/middleware.js';
import { createDocument, listDocuments, getDocument, deleteDocument, DocumentDuplicateError } from './service.js';
import { DocumentStorageError, getReadStream } from './storage.js';
import { MAX_UPLOAD_BYTES } from '@tunareader/shared';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { logger } from '../logger.js';
import { db } from '../db.js';
import { enqueueParseJob } from '../jobs/queue.js';

export const documentsRoutes = new Hono();

documentsRoutes.use('*', requireAuth);

documentsRoutes.post('/', async (c) => {
  const user = c.get('user' as never) as { id: string; email: string };

  const contentLength = c.req.header('content-length');
  if (contentLength && parseInt(contentLength, 10) > MAX_UPLOAD_BYTES + 4096) {
    return c.json({ error: 'file_too_large' }, 413);
  }

  let formData: FormData;
  try {
    formData = await c.req.formData();
  } catch {
    return c.json({ error: 'invalid_form' }, 400);
  }

  const fileEntry = formData.get('file');
  if (!(fileEntry instanceof File)) {
    return c.json({ error: 'missing_file' }, 400);
  }
  const file = fileEntry;

  async function* fileChunks(): AsyncIterable<Uint8Array> {
    const buf = await file.arrayBuffer();
    yield new Uint8Array(buf);
  }

  try {
    const doc = await createDocument(user.id, file.name, fileChunks());
    try {
      enqueueParseJob(db, { documentId: doc.id });
    } catch (enqueueErr) {
      logger.warn({ err: enqueueErr, docId: doc.id }, 'failed to enqueue parse job after upload');
    }
    return c.json(
      {
        id: doc.id,
        originalFilename: doc.originalFilename,
        byteSize: doc.byteSize,
        sha256: doc.sha256,
        createdAt: doc.createdAt,
      },
      201,
    );
  } catch (err) {
    if (err instanceof DocumentDuplicateError) {
      return c.json(
        {
          error: 'duplicate',
          existing: {
            id: err.existing.id,
            originalFilename: err.existing.originalFilename,
            createdAt: err.existing.createdAt,
          },
        },
        409,
      );
    }
    if (err instanceof DocumentStorageError) {
      if (err.code === 'TOO_LARGE') return c.json({ error: 'file_too_large' }, 413);
      if (err.code === 'INVALID_PDF') return c.json({ error: 'invalid_pdf' }, 400);
    }
    logger.error({ err }, 'document upload failed');
    return c.json({ error: 'upload_failed' }, 500);
  }
});

documentsRoutes.get('/', (c) => {
  const user = c.get('user' as never) as { id: string };
  const limit = parseInt(c.req.query('limit') ?? '50', 10);
  const cursor = c.req.query('cursor');
  const result = listDocuments(user.id, limit, cursor);
  return c.json(result);
});

documentsRoutes.get('/:id', (c) => {
  const user = c.get('user' as never) as { id: string };
  const doc = getDocument(user.id, c.req.param('id'));
  if (!doc) return c.json({ error: 'not_found' }, 404);
  return c.json(doc);
});

documentsRoutes.delete('/:id', async (c) => {
  const user = c.get('user' as never) as { id: string };
  const id = c.req.param('id');
  const result = await deleteDocument(user.id, id);
  if (!result.deleted) return c.json({ error: 'not_found' }, 404);
  return c.body(null, 204);
});

documentsRoutes.get('/:id/original', async (c) => {
  const user = c.get('user' as never) as { id: string };
  const doc = getDocument(user.id, c.req.param('id'));
  if (!doc) return c.json({ error: 'not_found' }, 404);

  try {
    const fileStats = await stat(doc.storedPath);
    const stream = getReadStream(doc.storedPath);
    const webStream = Readable.toWeb(stream as Readable) as ReadableStream;
    const encoded = encodeURIComponent(doc.originalFilename);

    return new Response(webStream, {
      headers: {
        'content-type': 'application/pdf',
        'content-length': String(fileStats.size),
        'content-disposition': `inline; filename*=UTF-8''${encoded}`,
      },
    });
  } catch (err) {
    logger.error({ err }, 'failed to stream document');
    return c.json({ error: 'file_not_found' }, 404);
  }
});
