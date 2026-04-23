import { nanoid } from 'nanoid';
import type { Db } from '@tunareader/db';

export type EmbedJobStatus = 'queued' | 'processing' | 'succeeded' | 'failed' | 'canceled';

export interface EmbedJobRecord {
  id: string;
  documentId: string;
  status: EmbedJobStatus;
  attempts: number;
  lastError: string | null;
  startedAt: number | null;
  finishedAt: number | null;
  createdAt: number;
}

export function enqueueEmbedJob(
  db: Db,
  opts: { documentId: string },
): { jobId: string } | null {
  // 이미 queued/processing 상태인 잡이 있으면 중복 인큐 방지
  const existing = db.raw
    .prepare(
      `SELECT id FROM embed_jobs WHERE document_id = ? AND status IN ('queued','processing') LIMIT 1`,
    )
    .get(opts.documentId) as { id: string } | undefined;
  if (existing) return null;

  const jobId = nanoid(21);
  db.raw
    .prepare(
      `INSERT INTO embed_jobs (id, document_id, status, attempts, created_at)
       VALUES (?, ?, 'queued', 0, ?)`,
    )
    .run(jobId, opts.documentId, Date.now());
  return { jobId };
}

export function claimNextEmbedJob(
  db: Db,
): { id: string; documentId: string; attempts: number } | null {
  const row = db.raw
    .prepare(
      `UPDATE embed_jobs SET status = 'processing', started_at = ?
       WHERE id = (
         SELECT id FROM embed_jobs WHERE status = 'queued' ORDER BY created_at ASC LIMIT 1
       )
       RETURNING id, document_id, attempts`,
    )
    .get(Date.now()) as { id: string; document_id: string; attempts: number } | undefined;
  if (!row) return null;
  return { id: row.id, documentId: row.document_id, attempts: row.attempts };
}

export function markEmbedProcessing(db: Db, jobId: string): void {
  db.raw
    .prepare(`UPDATE embed_jobs SET status = 'processing', started_at = ? WHERE id = ?`)
    .run(Date.now(), jobId);
}

export function markEmbedSucceeded(db: Db, jobId: string): void {
  db.raw
    .prepare(`UPDATE embed_jobs SET status = 'succeeded', finished_at = ? WHERE id = ?`)
    .run(Date.now(), jobId);
}

export function markEmbedFailed(db: Db, jobId: string, error: string, retry: boolean): void {
  if (retry) {
    db.raw
      .prepare(
        `UPDATE embed_jobs
         SET status = 'queued', attempts = attempts + 1, last_error = ?,
             started_at = NULL, finished_at = NULL
         WHERE id = ?`,
      )
      .run(error, jobId);
  } else {
    db.raw
      .prepare(
        `UPDATE embed_jobs
         SET status = 'failed', attempts = attempts + 1, last_error = ?, finished_at = ?
         WHERE id = ?`,
      )
      .run(error, Date.now(), jobId);
  }
}

export function reenqueueStuckEmbed(db: Db): number {
  const result = db.raw
    .prepare(`UPDATE embed_jobs SET status = 'queued', started_at = NULL WHERE status = 'processing'`)
    .run();
  return result.changes;
}

export function cancelEmbedJobsForDocument(db: Db, documentId: string): number {
  const result = db.raw
    .prepare(
      `UPDATE embed_jobs SET status = 'canceled', finished_at = ?
       WHERE document_id = ? AND status IN ('queued', 'processing')`,
    )
    .run(Date.now(), documentId);
  return result.changes;
}

export function getLatestEmbedJob(
  db: Db,
  documentId: string,
): EmbedJobRecord | null {
  const row = db.raw
    .prepare(
      `SELECT id, document_id, status, attempts, last_error, started_at, finished_at, created_at
       FROM embed_jobs WHERE document_id = ? ORDER BY created_at DESC LIMIT 1`,
    )
    .get(documentId) as {
    id: string;
    document_id: string;
    status: string;
    attempts: number;
    last_error: string | null;
    started_at: number | null;
    finished_at: number | null;
    created_at: number;
  } | undefined;
  if (!row) return null;
  return {
    id: row.id,
    documentId: row.document_id,
    status: row.status as EmbedJobStatus,
    attempts: row.attempts,
    lastError: row.last_error,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    createdAt: row.created_at,
  };
}
