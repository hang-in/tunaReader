import { Hono } from 'hono';
import { requireAuth } from '../auth/middleware.js';
import { sidecarHealth } from './client.js';
import { logger } from '../logger.js';

export const debugRoutes = new Hono();

debugRoutes.use('*', requireAuth);

debugRoutes.get('/sidecar-health', async (c) => {
  try {
    const result = await sidecarHealth(AbortSignal.timeout(3000));
    return c.json({ status: result.status, upstreamVersion: result.version });
  } catch (err) {
    logger.warn({ err }, 'sidecar health check failed');
    return c.json({ status: 'down', error: String(err) }, 502);
  }
});
