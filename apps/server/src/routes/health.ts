import { Hono } from 'hono';

export const healthRoutes = new Hono();

healthRoutes.get('/', (c) =>
  c.json({
    status: 'ok',
    version: process.env['npm_package_version'] ?? '0.0.0',
    uptimeMs: Math.floor(process.uptime() * 1000),
  }),
);
