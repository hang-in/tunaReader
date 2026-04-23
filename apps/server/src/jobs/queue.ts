import { eq, and, sql } from 'drizzle-orm';
import { parseJobs, documents } from '@tunareader/db';
import { nanoid } from 'nanoid';
import type { Db } from '@tunareader/db';

export type ParseJobStatus = 'queued' | 'processing' | 'succeeded' | 'failed' | 'canceled';

export interface JobRecord {
  id: string;
  documentId: string;
  status: ParseJobStatus;
  attempts: number;
  lastError: string | null;
  startedAt: number | null;
  finishedAt: number | null;
  createdAt: number;
}

export function enqueueParseJob(db: Db, opts: { documentId: string }): { jobId: string } {
  const jobId = nanoid(21);
  db.insert(parseJobs).values({
    id: jobId,
    documentId: opts.documentId,
    status: 'queued',
    attempts: 0,
    createdAt: Date.now(),
  }).run();
  return { jobId };
}

export function claimNextJob(
  db: Db,
): { id: string; documentId: string; attempts: number; backend: string | null } | null {
  // Atomic claim: UPDATE ... WHERE id = (SELECT id ... LIMIT 1) RETURNING *
  const row = db.raw
    .prepare(
      `UPDATE parse_jobs SET status = 'processing', started_at = ?
       WHERE id = (
         SELECT id FROM parse_jobs WHERE status = 'queued' ORDER BY created_at ASC LIMIT 1
       )
       RETURNING id, document_id, attempts, backend`,
    )
    .get(Date.now()) as { id: string; document_id: string; attempts: number; backend: string | null } | undefined;

  if (!row) return null;
  return { id: row.id, documentId: row.document_id, attempts: row.attempts, backend: row.backend };
}

export function markProcessing(db: Db, jobId: string): void {
  db.raw
    .prepare(`UPDATE parse_jobs SET status = 'processing', started_at = ? WHERE id = ?`)
    .run(Date.now(), jobId);
}

export function markSucceeded(db: Db, jobId: string): void {
  db.raw
    .prepare(`UPDATE parse_jobs SET status = 'succeeded', finished_at = ? WHERE id = ?`)
    .run(Date.now(), jobId);
}

export function markFailed(
  db: Db,
  jobId: string,
  error: string,
  retry: boolean,
  nextBackend?: 'marker' | 'docling',
): void {
  if (retry) {
    if (nextBackend) {
      db.raw
        .prepare(
          `UPDATE parse_jobs
           SET status = 'queued', attempts = attempts + 1, last_error = ?,
               started_at = NULL, finished_at = NULL, backend = ?
           WHERE id = ?`,
        )
        .run(error, nextBackend, jobId);
    } else {
      db.raw
        .prepare(
          `UPDATE parse_jobs
           SET status = 'queued', attempts = attempts + 1, last_error = ?,
               started_at = NULL, finished_at = NULL
           WHERE id = ?`,
        )
        .run(error, jobId);
    }
  } else {
    db.raw
      .prepare(
        `UPDATE parse_jobs
         SET status = 'failed', attempts = attempts + 1, last_error = ?, finished_at = ?
         WHERE id = ?`,
      )
      .run(error, Date.now(), jobId);
  }
}

export function reenqueueStuck(db: Db): number {
  const result = db.raw
    .prepare(`UPDATE parse_jobs SET status = 'queued', started_at = NULL WHERE status = 'processing'`)
    .run();
  return result.changes;
}

export function getParseStatus(
  db: Db,
  documentId: string,
): {
  status: ParseJobStatus;
  attempts: number;
  lastError?: string;
  startedAt?: number;
  finishedAt?: number;
  latestJobId: string;
} | null {
  const row = db.raw
    .prepare(
      `SELECT id, status, attempts, last_error, started_at, finished_at
       FROM parse_jobs WHERE document_id = ? ORDER BY created_at DESC LIMIT 1`,
    )
    .get(documentId) as {
    id: string;
    status: string;
    attempts: number;
    last_error: string | null;
    started_at: number | null;
    finished_at: number | null;
  } | undefined;

  if (!row) return null;
  return {
    latestJobId: row.id,
    status: row.status as ParseJobStatus,
    attempts: row.attempts,
    lastError: row.last_error ?? undefined,
    startedAt: row.started_at ?? undefined,
    finishedAt: row.finished_at ?? undefined,
  };
}

export function updateDocumentStatus(
  db: Db,
  documentId: string,
  status: 'uploaded' | 'parsing' | 'parsed' | 'failed',
): void {
  db.update(documents).set({ status }).where(eq(documents.id, documentId)).run();
}

export function cancelParseJobsForDocument(db: Db, documentId: string): number {
  const result = db.raw
    .prepare(
      `UPDATE parse_jobs SET status = 'canceled', finished_at = ?
       WHERE document_id = ? AND status IN ('queued', 'processing')`,
    )
    .run(Date.now(), documentId);
  return result.changes;
}
