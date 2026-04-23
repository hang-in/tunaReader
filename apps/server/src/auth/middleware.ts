import type { Context, Next } from 'hono';
import { parse as parseCookie } from 'cookie';
import { verifyAndLoadSession } from './session.js';

export async function requireAuth(c: Context, next: Next): Promise<Response | void> {
  const cookieHeader = c.req.header('cookie') ?? '';
  const parsed = parseCookie(cookieHeader);
  const raw = parsed['tunareader_session'];
  if (!raw) return c.json({ error: 'unauthorized' }, 401);

  const session = await verifyAndLoadSession(raw);
  if (!session) return c.json({ error: 'unauthorized' }, 401);

  c.set('user' as never, session.user);
  c.set('sessionId' as never, session.id);
  await next();
}
