import { createHmac, timingSafeEqual, randomBytes } from 'node:crypto';
import { parse as parseCookie, serialize as serializeCookie } from 'cookie';
import { db } from '../db.js';
import { sessions, users } from '@tunareader/db';
import { eq, and, gt } from 'drizzle-orm';
import { env } from '../env.js';

const COOKIE_NAME = 'tunareader_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function sign(sessionId: string): string {
  const hmac = createHmac('sha256', env.SESSION_SECRET).update(sessionId).digest('base64url');
  return `${sessionId}.${hmac}`;
}

function verify(value: string): string | null {
  const dot = value.lastIndexOf('.');
  if (dot < 0) return null;
  const sessionId = value.slice(0, dot);
  const hmac = value.slice(dot + 1);
  const expected = createHmac('sha256', env.SESSION_SECRET).update(sessionId).digest('base64url');
  const a = Buffer.from(hmac);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return null;
  return timingSafeEqual(a, b) ? sessionId : null;
}

export function buildSessionCookie(sessionId: string): string {
  const value = sign(sessionId);
  return serializeCookie(COOKIE_NAME, value, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_TTL_MS / 1000,
    secure: env.NODE_ENV === 'production',
  });
}

export function clearSessionCookie(): string {
  return serializeCookie(COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
}

export function createSession(
  userId: string,
  ua: string | undefined,
  ip: string | undefined,
): string {
  const sessionId = randomBytes(32).toString('base64url');
  const now = Date.now();
  db.insert(sessions)
    .values({
      id: sessionId,
      userId,
      createdAt: now,
      expiresAt: now + SESSION_TTL_MS,
      userAgent: ua,
      ip,
    })
    .run();
  return sessionId;
}

export async function verifyAndLoadSession(
  cookieValue: string,
): Promise<{ id: string; user: { id: string; email: string; displayName: string | null } } | null> {
  const sessionId = verify(cookieValue);
  if (!sessionId) return null;

  const now = Date.now();
  const row = db
    .select()
    .from(sessions)
    .where(and(eq(sessions.id, sessionId), gt(sessions.expiresAt, now)))
    .get();

  if (!row) {
    db.delete(sessions).where(eq(sessions.id, sessionId)).run();
    return null;
  }

  const user = db.select().from(users).where(eq(users.id, row.userId)).get();
  if (!user) return null;

  return { id: sessionId, user: { id: user.id, email: user.email, displayName: user.displayName } };
}

export function deleteSession(cookieHeader: string): void {
  const parsed = parseCookie(cookieHeader);
  const raw = parsed[COOKIE_NAME];
  if (!raw) return;
  const sessionId = verify(raw);
  if (sessionId) {
    db.delete(sessions).where(eq(sessions.id, sessionId)).run();
  }
}

export function getSessionIdFromCookie(cookieHeader: string): string | null {
  const parsed = parseCookie(cookieHeader);
  const raw = parsed[COOKIE_NAME];
  if (!raw) return null;
  return verify(raw);
}
