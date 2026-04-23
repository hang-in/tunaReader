import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { requestLog } from './middleware/request-log.js';
import { errorHandler } from './middleware/error.js';
import { healthRoutes } from './routes/health.js';
import { authRoutes } from './auth/routes.js';
import { documentsRoutes } from './documents/routes.js';
import { parsingRoutes } from './parsing/routes.js';
import { selectionsRoutes } from './selections/routes.js';
import { debugRoutes } from './sidecar/routes.js';
import { searchRoutes } from './search/routes.js';
import { env } from './env.js';

export const app = new Hono();

app.use('*', requestLog);

if (env.NODE_ENV === 'development') {
  app.use(
    '*',
    cors({
      origin: env.APP_BASE_URL,
      credentials: true,
    }),
  );
}

app.route('/api/health', healthRoutes);
app.route('/api/auth', authRoutes);
app.route('/api/documents', documentsRoutes);
app.route('/api/documents', parsingRoutes);
app.route('/api/documents', selectionsRoutes);
app.route('/api/documents', searchRoutes);
app.route('/api/debug', debugRoutes);

app.onError(errorHandler);

app.notFound((c) => c.json({ error: 'not_found' }, 404));
