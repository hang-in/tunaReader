import { describe, it, expect, vi, beforeEach } from 'vitest';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createDb } from '@tunareader/db';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { nanoid } from 'nanoid';
import { writeFileSync, mkdirSync } from 'node:fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const migrationsFolder = resolve(__dirname, '../../../../../packages/db/migrations');
const testDataDir = join(tmpdir(), `tunareader-parsing-routes-${randomBytes(4).toString('hex')}`);

vi.mock('../../env.js', () => ({
  env: {
    NODE_ENV: 'test',
    PORT: 3001,
    DATA_DIR: testDataDir,
    DB_PATH: ':memory:',
    SESSION_SECRET: 'testsecret_at_least_32_chars_long_here',
    APP_BASE_URL: 'http://localhost:5173',
    SMTP_HOST: '',
    SMTP_PORT: 587,
    SMTP_USER: '',
    SMTP_PASS: '',
    SMTP_FROM: 'test@example.com',
    PY_SIDECAR_URL: 'http://127.0.0.1:8001',
    PARSE_JOB_POLL_MS: 2000,
    PARSE_JOB_RETRY_MAX: 1,
    PARSE_JOB_TIMEOUT_MS: 1800000,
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
  const dbPath = join(tmpdir(), `tunareader-parsing-test-${randomBytes(8).toString('hex')}.db`);
  const db = createDb(dbPath);
  migrate(db, { migrationsFolder });
  return db;
}

let testDb: ReturnType<typeof createTestDb>;

vi.mock('../../db.js', () => ({
  get db() { return testDb; },
  closeDb: vi.fn(),
}));

async function setupUserAndDoc(status: 'uploaded' | 'parsing' | 'parsed' | 'failed' = 'uploaded') {
  const { nanoid: id } = await import('nanoid');
  const { users, documents } = await import('@tunareader/db');
  const { buildSessionCookie, createSession } = await import('../../auth/session.js');

  const userId = nanoid(21);
  const docId = nanoid(21);
  const now = Date.now();
  testDb.insert(users).values({ id: userId, email: `${userId}@test.com`, createdAt: now }).run();
  testDb.insert(documents).values({
    id: docId, userId, originalFilename: 'test.pdf',
    byteSize: 100, sha256: 'a'.repeat(64), storedPath: '/tmp/test.pdf',
    status, createdAt: now,
  }).run();
  const sessionId = createSession(userId, undefined, undefined);
  const cookie = `tunareader_session=${buildSessionCookie(sessionId).split(';')[0].split('=').slice(1).join('=')}`;
  return { userId, docId, cookie };
}

describe('parsing routes', () => {
  beforeEach(() => {
    testDb = createTestDb();
    vi.clearAllMocks();
  });

  it('POST /parse: uploaded status → auto-enqueued → 409 already_queued', async () => {
    const { app } = await import('../../app.js');
    const { enqueueParseJob } = await import('../../jobs/queue.js');
    const { docId, cookie } = await setupUserAndDoc('uploaded');
    enqueueParseJob(testDb, { documentId: docId });

    const req = new Request(`http://localhost/api/documents/${docId}/parse`, {
      method: 'POST',
      headers: { cookie },
    });
    const res = await app.fetch(req);
    expect(res.status).toBe(409);
    const body = await res.json() as { error: string };
    expect(body.error).toBe('already_queued');
  });

  it('POST /parse: failed status → 200 + re-enqueued', async () => {
    const { app } = await import('../../app.js');
    const { docId, cookie } = await setupUserAndDoc('failed');

    const req = new Request(`http://localhost/api/documents/${docId}/parse`, {
      method: 'POST',
      headers: { cookie },
    });
    const res = await app.fetch(req);
    expect(res.status).toBe(200);
    const body = await res.json() as { ok: boolean };
    expect(body.ok).toBe(true);
  });

  it('GET /parse-status: returns documentStatus and job fields', async () => {
    const { app } = await import('../../app.js');
    const { enqueueParseJob } = await import('../../jobs/queue.js');
    const { docId, cookie } = await setupUserAndDoc('uploaded');
    enqueueParseJob(testDb, { documentId: docId });

    const req = new Request(`http://localhost/api/documents/${docId}/parse-status`, {
      headers: { cookie },
    });
    const res = await app.fetch(req);
    expect(res.status).toBe(200);
    const body = await res.json() as { documentStatus: string; job: { status: string } | null };
    expect(body.documentStatus).toBe('uploaded');
    expect(body.job?.status).toBe('queued');
  });

  it('GET /markdown: not parsed → 404 not_parsed', async () => {
    const { app } = await import('../../app.js');
    const { docId, cookie } = await setupUserAndDoc('uploaded');

    const req = new Request(`http://localhost/api/documents/${docId}/markdown`, {
      headers: { cookie },
    });
    const res = await app.fetch(req);
    expect(res.status).toBe(404);
    const body = await res.json() as { error: string };
    expect(body.error).toBe('not_parsed');
  });

  it('GET /attachments/:name: path traversal → 400', async () => {
    const { app } = await import('../../app.js');
    const { docId, cookie } = await setupUserAndDoc('parsed');

    const req = new Request(`http://localhost/api/documents/${docId}/attachments/..%2F..%2Fetc%2Fpasswd`, {
      headers: { cookie },
    });
    const res = await app.fetch(req);
    expect(res.status).toBe(400);
  });
});
