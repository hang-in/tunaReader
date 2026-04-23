import { serve } from '@hono/node-server';
import { app } from './app.js';
import { env } from './env.js';
import { logger } from './logger.js';
import { closeDb } from './db.js';
import { startWorker } from './jobs/worker.js';

const server = serve({ fetch: app.fetch, port: env.PORT });
logger.info({ port: env.PORT }, 'server started');

const worker = startWorker();

function shutdown(signal: string): void {
  logger.info({ signal }, 'shutting down');
  void worker.stop().then(() => {
    server.close(() => {
      closeDb();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
