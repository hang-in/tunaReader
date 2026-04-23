import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { InviteRedeem, MagicLinkRequest } from '@tunareader/shared';
import { redeemInviteCode } from './invite.js';
import { generateToken, storeMagicLinkToken, buildMagicLinkUrl, verifyMagicLinkToken } from './magic-link.js';
import { buildSessionCookie, clearSessionCookie, createSession, deleteSession } from './session.js';
import { requireAuth } from './middleware.js';
import { db } from '../db.js';
import { users } from '@tunareader/db';
import { eq } from 'drizzle-orm';
import { env } from '../env.js';
import { logger } from '../logger.js';
import { sendMagicLinkEmail } from './mailer.js';

export const authRoutes = new Hono();

authRoutes.post('/invite/redeem', zValidator('json', InviteRedeem), (c) => {
  const { code, email } = c.req.valid('json');
  try {
    const result = redeemInviteCode(code, email);
    return c.json(result, 201);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    const status = e.status ?? 500;
    if (status === 404) return c.json({ error: 'not_found' }, 404);
    if (status === 409) return c.json({ error: 'already_redeemed' }, 409);
    if (status === 400) return c.json({ error: 'email_mismatch' }, 400);
    throw err;
  }
});

authRoutes.post('/magic-link/request', zValidator('json', MagicLinkRequest), async (c) => {
  const { email } = c.req.valid('json');
  const normalized = email.toLowerCase();

  const user = db.select().from(users).where(eq(users.email, normalized)).get();
  if (!user) {
    logger.info({ email: normalized }, 'magic link requested for unknown email');
    return c.json({ sent: true });
  }

  const { plain, hash } = generateToken();
  storeMagicLinkToken(user.id, hash);
  const url = buildMagicLinkUrl(plain);

  let previewUrl: string | undefined;
  try {
    previewUrl = await sendMagicLinkEmail(normalized, url);
  } catch (err) {
    logger.error({ err }, 'failed to send magic link email');
  }

  const body: Record<string, unknown> = { sent: true };
  if (env.NODE_ENV !== 'production' && previewUrl) {
    body['previewUrl'] = previewUrl;
  }
  return c.json(body);
});

authRoutes.get('/magic-link/verify', async (c) => {
  const token = c.req.query('token');
  if (!token) return c.json({ error: 'missing_token' }, 400);

  const result = verifyMagicLinkToken(token);
  if (!result) return c.json({ error: 'invalid_or_expired' }, 400);

  const ua = c.req.header('user-agent');
  const ip = c.req.header('x-forwarded-for') ?? c.req.header('x-real-ip');
  const sessionId = createSession(result.userId, ua, ip);
  const cookie = buildSessionCookie(sessionId);

  c.header('set-cookie', cookie);
  return c.json({ ok: true });
});

authRoutes.get('/me', requireAuth, (c) => {
  const user = c.get('user' as never) as { id: string; email: string; displayName: string | null };
  return c.json({ id: user.id, email: user.email, displayName: user.displayName });
});

authRoutes.post('/logout', (c) => {
  const cookieHeader = c.req.header('cookie') ?? '';
  deleteSession(cookieHeader);
  c.header('set-cookie', clearSessionCookie());
  return c.json({ ok: true });
});
