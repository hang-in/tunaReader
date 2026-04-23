import { db } from '../db.js';
import { documents, deleteVectorsByDoc, deleteFtsByDoc } from '@tunareader/db';
import { eq, and, lt, desc, or } from 'drizzle-orm';
import { unlinkSync } from 'node:fs';
import { saveUploadedFile, removeDocumentDir, removeStoredFile, removeDocumentDirIfEmpty, DocumentStorageError } from './storage.js';
import { cancelParseJobsForDocument } from '../jobs/queue.js';
import { cancelEmbedJobsForDocument } from '../jobs/embed-queue.js';
import { logger } from '../logger.js';
import { MAX_UPLOAD_BYTES } from '@tunareader/shared';

export interface ExistingDocumentInfo {
  id: string;
  originalFilename: string;
  createdAt: number;
}

export class DocumentDuplicateError extends Error {
  constructor(public existing: ExistingDocumentInfo) {
    super('duplicate');
  }
}

export interface DocumentRecord {
  id: string;
  userId: string;
  originalFilename: string;
  byteSize: number;
  sha256: string;
  storedPath: string;
  status: 'uploaded' | 'parsing' | 'parsed' | 'failed';
  createdAt: number;
}

export function findDocumentBySha256(userId: string, sha256: string): ExistingDocumentInfo | null {
  const row = db
    .select({
      id: documents.id,
      originalFilename: documents.originalFilename,
      createdAt: documents.createdAt,
    })
    .from(documents)
    .where(and(eq(documents.userId, userId), eq(documents.sha256, sha256)))
    .get();
  return row ?? null;
}

export async function createDocument(
  userId: string,
  filename: string,
  source: AsyncIterable<Uint8Array>,
): Promise<DocumentRecord> {
  const { docId, byteSize, sha256, storedPath } = await saveUploadedFile(
    userId,
    source,
    MAX_UPLOAD_BYTES,
  );

  const existing = findDocumentBySha256(userId, sha256);
  if (existing) {
    await removeStoredFile(storedPath).catch((err) =>
      logger.warn({ err, storedPath }, 'failed to cleanup duplicate upload file'),
    );
    await removeDocumentDirIfEmpty(userId, docId).catch(() => {});
    throw new DocumentDuplicateError(existing);
  }

  try {
    const doc = db
      .insert(documents)
      .values({
        id: docId,
        userId,
        originalFilename: filename,
        byteSize,
        sha256,
        storedPath,
        status: 'uploaded',
        createdAt: Date.now(),
      })
      .returning()
      .get();
    return doc as DocumentRecord;
  } catch (err) {
    try { unlinkSync(storedPath); } catch { /* ignore */ }
    throw err;
  }
}

export function listDocuments(
  userId: string,
  limit = 50,
  cursor?: string,
): { items: DocumentRecord[]; nextCursor?: string } {
  const maxLimit = Math.min(limit, 200);

  let query = db
    .select()
    .from(documents)
    .where(eq(documents.userId, userId))
    .orderBy(desc(documents.createdAt), desc(documents.id))
    .limit(maxLimit + 1);

  if (cursor) {
    try {
      const decoded = JSON.parse(Buffer.from(cursor, 'base64').toString()) as {
        createdAt: number;
        id: string;
      };
      query = db
        .select()
        .from(documents)
        .where(
          and(
            eq(documents.userId, userId),
            or(
              lt(documents.createdAt, decoded.createdAt),
              and(
                eq(documents.createdAt, decoded.createdAt),
                lt(documents.id, decoded.id),
              ),
            ),
          ),
        )
        .orderBy(desc(documents.createdAt), desc(documents.id))
        .limit(maxLimit + 1);
    } catch {
      // invalid cursor, ignore
    }
  }

  const rows = query.all() as DocumentRecord[];
  const hasMore = rows.length > maxLimit;
  const items = hasMore ? rows.slice(0, maxLimit) : rows;

  let nextCursor: string | undefined;
  if (hasMore && items.length > 0) {
    const last = items[items.length - 1];
    nextCursor = Buffer.from(JSON.stringify({ createdAt: last.createdAt, id: last.id })).toString('base64');
  }

  return { items, nextCursor };
}

export function getDocument(userId: string, docId: string): DocumentRecord | null {
  const row = db
    .select()
    .from(documents)
    .where(and(eq(documents.id, docId), eq(documents.userId, userId)))
    .get();
  return (row as DocumentRecord) ?? null;
}

/** Internal use only — no user ownership check */
export function getDocumentById(docId: string): DocumentRecord | null {
  const row = db.select().from(documents).where(eq(documents.id, docId)).get();
  return (row as DocumentRecord) ?? null;
}

export async function deleteDocument(userId: string, docId: string): Promise<{ deleted: boolean }> {
  const doc = getDocument(userId, docId);
  if (!doc) return { deleted: false };

  cancelParseJobsForDocument(db, docId);
  cancelEmbedJobsForDocument(db, docId);

  deleteVectorsByDoc(db.raw, docId);
  deleteFtsByDoc(db.raw, docId);

  db.delete(documents).where(and(eq(documents.id, docId), eq(documents.userId, userId))).run();

  try {
    await removeDocumentDir(userId, docId);
  } catch (err) {
    logger.warn({ err, userId, docId }, 'failed to remove document directory');
  }

  return { deleted: true };
}
