import path from 'node:path';
import { db } from '../db.js';
import { env } from '../env.js';
import { logger } from '../logger.js';
import {
  claimNextJob,
  markFailed,
  markSucceeded,
  reenqueueStuck,
  updateDocumentStatus,
} from './queue.js';
import {
  claimNextEmbedJob,
  markEmbedFailed,
  markEmbedSucceeded,
  reenqueueStuckEmbed,
  enqueueEmbedJob,
} from './embed-queue.js';
import { sidecarParse, SidecarError } from '../sidecar/client.js';
import { loadBlocksIntoDb } from '../parsing/blocks-loader.js';
import { getDocumentById } from '../documents/service.js';
import { runEmbedJob } from '../embedding/service.js';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class ParseWorker {
  private timer?: NodeJS.Timeout;
  private running = false;
  private stopping = false;

  start(): void {
    logger.info('parse worker started');
    this.timer = setInterval(() => void this.tick(), env.PARSE_JOB_POLL_MS);
  }

  async stop(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    const t0 = Date.now();
    while (this.running && Date.now() - t0 < 5000) {
      await sleep(100);
    }
    logger.info('parse worker stopped');
  }

  async tickOnce(): Promise<void> {
    await this.tick();
  }

  private async tick(): Promise<void> {
    if (this.running || this.stopping) return;

    // 파싱 잡 우선 처리
    const parseJob = claimNextJob(db);
    if (parseJob) {
      this.running = true;
      try {
        await this.runParse(parseJob);
      } finally {
        this.running = false;
      }
      return;
    }

    // 임베딩 잡
    const embedJob = claimNextEmbedJob(db);
    if (embedJob) {
      this.running = true;
      try {
        await this.runEmbed(embedJob);
      } finally {
        this.running = false;
      }
    }
  }

  private async runParse(job: { id: string; documentId: string; attempts: number; backend?: string | null }): Promise<void> {
    const backend = (job.backend ?? 'marker') as 'marker' | 'docling';
    const doc = getDocumentById(job.documentId);
    if (!doc) {
      markFailed(db, job.id, 'document_not_found', false);
      return;
    }

    updateDocumentStatus(db, doc.id, 'parsing');

    const outDir = path.join(env.DATA_DIR, 'pdfs', doc.userId, doc.id, 'parsed');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), env.PARSE_JOB_TIMEOUT_MS);

    try {
      const result = await sidecarParse(
        { documentId: doc.id, pdfPath: doc.storedPath, outDir, device: 'cpu', backend },
        controller.signal,
      );
      if (result.status !== 'succeeded') {
        throw new SidecarError(result.error ?? 'sidecar_returned_failed');
      }
      if (result.blocksPath) {
        await loadBlocksIntoDb(db, doc.id, result.blocksPath);
      }
      updateDocumentStatus(db, doc.id, 'parsed');
      // 성공한 backend 기록
      db.raw.prepare(`UPDATE parse_jobs SET backend = ? WHERE id = ?`).run(backend, job.id);
      markSucceeded(db, job.id);
      // 임베딩 자동 인큐
      enqueueEmbedJob(db, { documentId: doc.id });
      logger.info({ jobId: job.id, backend, tookMs: result.tookMs }, 'parse succeeded');
    } catch (err) {
      if (backend === 'marker' && job.attempts < env.PARSE_JOB_RETRY_MAX) {
        // Marker 실패 → 다음 tick에서 Docling으로 재시도
        markFailed(db, job.id, String(err), true, 'docling');
        logger.warn({ jobId: job.id, err: String(err) }, 'marker failed, will retry with docling');
      } else {
        markFailed(db, job.id, String(err), false);
        updateDocumentStatus(db, doc.id, 'failed');
        logger.error({ jobId: job.id, backend, err: String(err) }, 'parse failed terminally');
      }
    } finally {
      clearTimeout(timeout);
    }
  }

  private async runEmbed(job: { id: string; documentId: string; attempts: number }): Promise<void> {
    try {
      await runEmbedJob(db, { documentId: job.documentId });
      markEmbedSucceeded(db, job.id);
      logger.info({ jobId: job.id }, 'embed succeeded');
    } catch (err) {
      const retry = job.attempts + 1 <= env.EMBED_JOB_RETRY_MAX;
      markEmbedFailed(db, job.id, String(err), retry);
      logger.warn({ jobId: job.id, err: String(err), retry }, 'embed failed');
    }
  }
}

export function startWorker(): ParseWorker {
  const recoveredParse = reenqueueStuck(db);
  if (recoveredParse > 0) {
    logger.warn({ count: recoveredParse }, 'reenqueued stuck parse jobs');
  }
  const recoveredEmbed = reenqueueStuckEmbed(db);
  if (recoveredEmbed > 0) {
    logger.warn({ count: recoveredEmbed }, 'reenqueued stuck embed jobs');
  }
  const worker = new ParseWorker();
  worker.start();
  return worker;
}
