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

const testDataDir = join(tmpdir(), `tunareader-upload-test-${randomBytes(4).toString('hex')}`);

vi.mock('../../env.js', () => ({
  env: {
    NODE_ENV: 'test',
    PORT: 3001,
    DATA_DIR: testDataDir,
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

function createTestDb() {
  const path = join(tmpdir(), `tunareader-test-${randomBytes(8).toString('hex')}.db`);
  const db = createDb(path);
  migrate(db, { migrationsFolder });
  return db;
}

let testDb: ReturnType<typeof createTestDb>;

vi.mock('../../db.js', () => ({
  get db() { return testDb; },
  closeDb: vi.fn(),
}));

const PDF_HEADER = Buffer.from('%PDF-1.4\ntest content', 'utf-8');

beforeEach(() => {
  testDb = createTestDb();
});

describe('POST /api/documents', () => {
  it('uploads a valid PDF and returns document info', async () => {
    const { nanoid } = await import('nanoid');
    const { users } = await import('@tunareader/db');
    const { buildSessionCookie, createSession } = await import('../../auth/session.js');
    const { app } = await import('../../app.js');

    const userId = nanoid(21);
    testDb.insert(users).values({ id: userId, email: 'uploader@example.com', createdAt: Date.now() }).run();
    const sessionId = createSession(userId, undefined, undefined);
    const cookieValue = buildSessionCookie(sessionId).split(';')[0].split('=').slice(1).join('=');

    const formData = new FormData();
    formData.append('file', new File([PDF_HEADER], 'test.pdf', { type: 'application/pdf' }));

    const req = new Request('http://localhost/api/documents', {
      method: 'POST',
      headers: { cookie: `tunareader_session=${cookieValue}` },
      body: formData,
    });
    const res = await app.fetch(req);
    expect(res.status).toBe(201);
    const body = await res.json() as { id: string; sha256: string };
    expect(body.id).toBeTruthy();
    expect(body.sha256).toHaveLength(64);
  });

  it('rejects non-PDF files with 400', async () => {
    const { nanoid } = await import('nanoid');
    const { users } = await import('@tunareader/db');
    const { buildSessionCookie, createSession } = await import('../../auth/session.js');
    const { app } = await import('../../app.js');

    const userId = nanoid(21);
    testDb.insert(users).values({ id: userId, email: 'uploader2@example.com', createdAt: Date.now() }).run();
    const sessionId = createSession(userId, undefined, undefined);
    const cookieValue = buildSessionCookie(sessionId).split(';')[0].split('=').slice(1).join('=');

    const formData = new FormData();
    formData.append('file', new File([Buffer.from('not a pdf')], 'fake.pdf', { type: 'application/pdf' }));

    const req = new Request('http://localhost/api/documents', {
      method: 'POST',
      headers: { cookie: `tunareader_session=${cookieValue}` },
      body: formData,
    });
    const res = await app.fetch(req);
    expect(res.status).toBe(400);
  });

  it('returns 401 without authentication', async () => {
    const { app } = await import('../../app.js');
    const formData = new FormData();
    formData.append('file', new File([PDF_HEADER], 'test.pdf'));
    const req = new Request('http://localhost/api/documents', {
      method: 'POST',
      body: formData,
    });
    const res = await app.fetch(req);
    expect(res.status).toBe(401);
  });

  it('rejects duplicate upload with 409 and returns existing doc info', async () => {
    const { nanoid } = await import('nanoid');
    const { users } = await import('@tunareader/db');
    const { buildSessionCookie, createSession } = await import('../../auth/session.js');
    const { app } = await import('../../app.js');

    const userId = nanoid(21);
    testDb.insert(users).values({ id: userId, email: 'duptest@example.com', createdAt: Date.now() }).run();
    const sessionId = createSession(userId, undefined, undefined);
    const cookieValue = buildSessionCookie(sessionId).split(';')[0].split('=').slice(1).join('=');

    const pdfFile = new File([PDF_HEADER], 'dup.pdf', { type: 'application/pdf' });

    const req1 = new Request('http://localhost/api/documents', {
      method: 'POST',
      headers: { cookie: `tunareader_session=${cookieValue}` },
      body: (() => { const fd = new FormData(); fd.append('file', pdfFile); return fd; })(),
    });
    const res1 = await app.fetch(req1);
    expect(res1.status).toBe(201);
    const body1 = await res1.json() as { id: string };
    const firstId = body1.id;

    const req2 = new Request('http://localhost/api/documents', {
      method: 'POST',
      headers: { cookie: `tunareader_session=${cookieValue}` },
      body: (() => { const fd = new FormData(); fd.append('file', pdfFile); return fd; })(),
    });
    const res2 = await app.fetch(req2);
    expect(res2.status).toBe(409);
    const body2 = await res2.json() as { error: string; existing: { id: string } };
    expect(body2.error).toBe('duplicate');
    expect(body2.existing.id).toBe(firstId);

    const { documents } = await import('@tunareader/db');
    const sha256 = (await import('../../documents/service.js')).findDocumentBySha256(userId, body1.id);
    const count = testDb.raw.prepare('SELECT COUNT(*) as c FROM documents WHERE user_id = ?').get(userId) as { c: number };
    expect(count.c).toBe(1);
  });

  it('allows different users to upload the same file', async () => {
    const { nanoid } = await import('nanoid');
    const { users } = await import('@tunareader/db');
    const { buildSessionCookie, createSession } = await import('../../auth/session.js');
    const { app } = await import('../../app.js');

    const userA = nanoid(21);
    const userB = nanoid(21);
    const now = Date.now();
    testDb.insert(users).values([
      { id: userA, email: 'dup_userA@example.com', createdAt: now },
      { id: userB, email: 'dup_userB@example.com', createdAt: now },
    ]).run();

    const pdfFile = new File([PDF_HEADER], 'shared.pdf', { type: 'application/pdf' });

    const sessionA = createSession(userA, undefined, undefined);
    const cookieA = buildSessionCookie(sessionA).split(';')[0].split('=').slice(1).join('=');
    const req1 = new Request('http://localhost/api/documents', {
      method: 'POST',
      headers: { cookie: `tunareader_session=${cookieA}` },
      body: (() => { const fd = new FormData(); fd.append('file', pdfFile); return fd; })(),
    });
    const res1 = await app.fetch(req1);
    expect(res1.status).toBe(201);

    const sessionB = createSession(userB, undefined, undefined);
    const cookieB = buildSessionCookie(sessionB).split(';')[0].split('=').slice(1).join('=');
    const req2 = new Request('http://localhost/api/documents', {
      method: 'POST',
      headers: { cookie: `tunareader_session=${cookieB}` },
      body: (() => { const fd = new FormData(); fd.append('file', pdfFile); return fd; })(),
    });
    const res2 = await app.fetch(req2);
    expect(res2.status).toBe(201);

    const count = testDb.raw.prepare('SELECT COUNT(*) as c FROM documents').get() as { c: number };
    expect(count.c).toBe(2);
  });

  it('returns 404 for another users document', async () => {
    const { nanoid } = await import('nanoid');
    const { users, documents } = await import('@tunareader/db');
    const { buildSessionCookie, createSession } = await import('../../auth/session.js');
    const { app } = await import('../../app.js');

    const userId1 = nanoid(21);
    const userId2 = nanoid(21);
    const now = Date.now();
    testDb.insert(users).values([
      { id: userId1, email: 'user1@example.com', createdAt: now },
      { id: userId2, email: 'user2@example.com', createdAt: now },
    ]).run();

    const docId = nanoid(21);
    testDb.insert(documents).values({
      id: docId,
      userId: userId2,
      originalFilename: 'other.pdf',
      byteSize: 100,
      sha256: 'abc123'.padEnd(64, '0'),
      storedPath: '/tmp/other.pdf',
      status: 'uploaded',
      createdAt: now,
    }).run();

    const sessionId = createSession(userId1, undefined, undefined);
    const cookieValue = buildSessionCookie(sessionId).split(';')[0].split('=').slice(1).join('=');

    const req = new Request(`http://localhost/api/documents/${docId}`, {
      headers: { cookie: `tunareader_session=${cookieValue}` },
    });
    const res = await app.fetch(req);
    expect(res.status).toBe(404);
  });
});
