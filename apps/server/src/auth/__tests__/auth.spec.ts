import { describe, it, expect, vi, beforeEach } from 'vitest';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createDb } from '@tunareader/db';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const migrationsFolder = resolve(__dirname, '../../../../../packages/db/migrations');

function createTestDb() {
  const path = join(tmpdir(), `tunareader-test-${randomBytes(8).toString('hex')}.db`);
  const db = createDb(path);
  migrate(db, { migrationsFolder });
  return db;
}

vi.mock('../../env.js', () => ({
  env: {
    NODE_ENV: 'test',
    PORT: 3001,
    DATA_DIR: './data',
    DB_PATH: ':memory:',
    SESSION_SECRET: 'testsecret_at_least_32_chars_long_here_ok',
    APP_BASE_URL: 'http://localhost:5173',
    SMTP_HOST: 'smtp.ethereal.email',
    SMTP_PORT: 587,
    SMTP_USER: '',
    SMTP_PASS: '',
    SMTP_FROM: 'test@example.com',
    PY_SIDECAR_URL: 'http://127.0.0.1:8001',
    LOG_LEVEL: 'silent',
  },
}));

vi.mock('../../logger.js', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));

vi.mock('../../auth/mailer.js', () => ({
  sendMagicLinkEmail: vi.fn().mockResolvedValue(undefined),
}));

let testDb: ReturnType<typeof createTestDb>;

vi.mock('../../db.js', () => {
  return {
    get db() { return testDb; },
    closeDb: vi.fn(),
  };
});

const { inviteCodes, users, magicLinkTokens, sessions } = await import('@tunareader/db');
const { eq } = await import('drizzle-orm');
const { nanoid } = await import('nanoid');

beforeEach(() => {
  testDb = createTestDb();
});

describe('POST /api/auth/invite/redeem', () => {
  it('redeems a valid invite code and creates a user', async () => {
    const { app } = await import('../../app.js');
    const code = 'TESTCODE12AB';
    const email = 'alice@example.com';
    const now = Date.now();
    testDb.insert(inviteCodes).values({ code, email, createdAt: now }).run();

    const req = new Request('http://localhost/api/auth/invite/redeem', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, email }),
    });
    const res = await app.fetch(req);
    expect(res.status).toBe(201);
    const body = await res.json() as { userId: string };
    expect(body.userId).toBeTruthy();

    const user = testDb.select().from(users).where(eq(users.email, email)).get();
    expect(user).toBeTruthy();
  });

  it('returns 400 on email mismatch', async () => {
    const { app } = await import('../../app.js');
    const code = 'TESTCODE12CD';
    testDb.insert(inviteCodes).values({ code, email: 'bob@example.com', createdAt: Date.now() }).run();

    const req = new Request('http://localhost/api/auth/invite/redeem', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, email: 'wrong@example.com' }),
    });
    const res = await app.fetch(req);
    expect(res.status).toBe(400);
  });

  it('returns 409 on already redeemed code', async () => {
    const { app } = await import('../../app.js');
    const code = 'TESTCODE12EF';
    const now = Date.now();
    const userId = nanoid(21);
    testDb.insert(users).values({ id: userId, email: 'carol@example.com', createdAt: now }).run();
    testDb.insert(inviteCodes).values({
      code, email: 'carol@example.com', createdAt: now, redeemedAt: now, redeemedBy: userId,
    }).run();

    const req = new Request('http://localhost/api/auth/invite/redeem', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, email: 'carol@example.com' }),
    });
    const res = await app.fetch(req);
    expect(res.status).toBe(409);
  });
});

describe('GET /api/auth/magic-link/verify', () => {
  it('verifies a valid token and sets session cookie', async () => {
    const { createHash } = await import('node:crypto');
    const { app } = await import('../../app.js');

    const userId = nanoid(21);
    const now = Date.now();
    testDb.insert(users).values({ id: userId, email: 'dave@example.com', createdAt: now }).run();

    const plain = randomBytes(32).toString('base64url');
    const hash = createHash('sha256').update(plain).digest('hex');
    testDb.insert(magicLinkTokens).values({
      tokenHash: hash,
      userId,
      createdAt: now,
      expiresAt: now + 15 * 60 * 1000,
    }).run();

    const req = new Request(`http://localhost/api/auth/magic-link/verify?token=${encodeURIComponent(plain)}`);
    const res = await app.fetch(req);
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toContain('tunareader_session');

    const sessionRow = testDb.select().from(sessions).where(eq(sessions.userId, userId)).get();
    expect(sessionRow).toBeTruthy();
  });

  it('returns 400 for expired token', async () => {
    const { createHash } = await import('node:crypto');
    const { app } = await import('../../app.js');

    const userId = nanoid(21);
    const now = Date.now();
    testDb.insert(users).values({ id: userId, email: 'eve@example.com', createdAt: now }).run();

    const plain = randomBytes(32).toString('base64url');
    const hash = createHash('sha256').update(plain).digest('hex');
    testDb.insert(magicLinkTokens).values({
      tokenHash: hash,
      userId,
      createdAt: now - 20 * 60 * 1000,
      expiresAt: now - 5 * 60 * 1000,
    }).run();

    const req = new Request(`http://localhost/api/auth/magic-link/verify?token=${encodeURIComponent(plain)}`);
    const res = await app.fetch(req);
    expect(res.status).toBe(400);
  });
});

describe('GET /api/auth/me', () => {
  it('returns 401 without cookie', async () => {
    const { app } = await import('../../app.js');
    const req = new Request('http://localhost/api/auth/me');
    const res = await app.fetch(req);
    expect(res.status).toBe(401);
  });

  it('returns user info with valid session', async () => {
    const { app } = await import('../../app.js');
    const { buildSessionCookie, createSession } = await import('../session.js');

    const userId = nanoid(21);
    const now = Date.now();
    testDb.insert(users).values({ id: userId, email: 'frank@example.com', createdAt: now }).run();

    const sessionId = createSession(userId, undefined, undefined);
    const cookie = buildSessionCookie(sessionId);
    const cookieValue = cookie.split(';')[0].split('=').slice(1).join('=');

    const req = new Request('http://localhost/api/auth/me', {
      headers: { cookie: `tunareader_session=${cookieValue}` },
    });
    const res = await app.fetch(req);
    expect(res.status).toBe(200);
    const body = await res.json() as { email: string };
    expect(body.email).toBe('frank@example.com');
  });
});
