import type { MiddlewareHandler } from 'hono';
import { logger } from '../logger.js';

export const requestLog: MiddlewareHandler = async (c, next) => {
  const start = Date.now();
  await next();
  const ms = Date.now() - start;
  logger.info(
    { method: c.req.method, path: c.req.path, status: c.res.status, ms },
    'request',
  );
};
