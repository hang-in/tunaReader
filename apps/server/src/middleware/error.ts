import type { ErrorHandler } from 'hono';
import { logger } from '../logger.js';
import { env } from '../env.js';

export const errorHandler: ErrorHandler = (err, c) => {
  logger.error({ err }, 'unhandled error');
  const body: Record<string, unknown> = { error: 'internal_error' };
  if (env.NODE_ENV !== 'production') {
    body['message'] = err.message;
    body['stack'] = err.stack;
  }
  return c.json(body, 500);
};
