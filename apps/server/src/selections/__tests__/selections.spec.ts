import { describe, it, expect, vi, beforeEach } from 'vitest';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createDb } from '@tunareader/db';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { nanoid } from 'nanoid';

const __dirname = dirname(fileURLToPath(import.meta.url));
const migrationsFolder = resolve(__dirname, '../../../../../packages/db/migrations');

vi.mock('../../env.js', () => ({
  env: {
    NODE_ENV: 'test',
    PORT: 3001,
    DATA_DIR: tmpdir(),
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
  const dbPath = join(tmpdir(), `tunareader-sel-test-${randomBytes(8).toString('hex')}.db`);
  const db = createDb(dbPath);
  migrate(db, { migrationsFolder });
  return db;
}

type TestDb = ReturnType<typeof createTestDb>;
let testDb: TestDb;

vi.mock('../../db.js', () => ({
  get db() { return testDb; },
  closeDb: vi.fn(),
}));

async function setupUserAndDoc(status: 'uploaded' | 'parsed' = 'uploaded') {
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

const sampleRect = { x0: 10, y0: 10, x1: 100, y1: 30 };

describe('selections API', () => {
  beforeEach(() => {
    testDb = createTestDb();
    vi.clearAllMocks();
  });

  it('POST /selections: creates selection and returns correct structure', async () => {
    const { app } = await import('../../app.js');
    const { docId, cookie } = await setupUserAndDoc();

    const req = new Request(`http://localhost/api/documents/${docId}/selections`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ page: 1, rects: [sampleRect], selectedText: 'hello world' }),
    });
    const res = await app.fetch(req);
    expect(res.status).toBe(201);
    const body = await res.json() as { id: string; page: number; rects: typeof sampleRect[]; selectedText: string; blockId: null };
    expect(body.id).toBeTruthy();
    expect(body.page).toBe(1);
    expect(body.rects).toHaveLength(1);
    expect(body.selectedText).toBe('hello world');
    expect(body.blockId).toBeNull(); // uploaded status, no block matching
  });

  it('POST /selections on another user document → 404', async () => {
    const { users, documents } = await import('@tunareader/db');
    const { buildSessionCookie, createSession } = await import('../../auth/session.js');
    const { app } = await import('../../app.js');

    // owner user
    const ownerId = nanoid(21);
    const attackerId = nanoid(21);
    const now = Date.now();
    testDb.insert(users).values([
      { id: ownerId, email: 'owner@test.com', createdAt: now },
      { id: attackerId, email: 'attacker@test.com', createdAt: now },
    ]).run();
    const docId = nanoid(21);
    testDb.insert(documents).values({
      id: docId, userId: ownerId, originalFilename: 'secret.pdf',
      byteSize: 100, sha256: 'b'.repeat(64), storedPath: '/tmp/s.pdf',
      status: 'uploaded', createdAt: now,
    }).run();

    const sessionId = createSession(attackerId, undefined, undefined);
    const cookie = `tunareader_session=${buildSessionCookie(sessionId).split(';')[0].split('=').slice(1).join('=')}`;

    const req = new Request(`http://localhost/api/documents/${docId}/selections`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ page: 1, rects: [sampleRect], selectedText: 'try' }),
    });
    const res = await app.fetch(req);
    expect(res.status).toBe(404);
  });

  it('POST /selections: invalid page (0) → 400', async () => {
    const { app } = await import('../../app.js');
    const { docId, cookie } = await setupUserAndDoc();

    const req = new Request(`http://localhost/api/documents/${docId}/selections`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ page: 0, rects: [sampleRect], selectedText: 'test' }),
    });
    const res = await app.fetch(req);
    expect(res.status).toBe(400);
  });

  it('POST /selections on parsed doc → blockId may be set', async () => {
    const { documentBlocks } = await import('@tunareader/db');
    const { app } = await import('../../app.js');
    const { docId, cookie } = await setupUserAndDoc('parsed');

    // Insert a block that overlaps with sampleRect
    testDb.insert(documentBlocks).values({
      id: nanoid(21),
      documentId: docId,
      page: 1,
      blockType: 'text',
      bboxJson: JSON.stringify(sampleRect),
      mdOffsetStart: 0,
      mdOffsetEnd: 10,
      headingLevel: null,
      textPreview: 'hello',
    }).run();

    const req = new Request(`http://localhost/api/documents/${docId}/selections`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ page: 1, rects: [sampleRect], selectedText: 'hello' }),
    });
    const res = await app.fetch(req);
    expect(res.status).toBe(201);
    const body = await res.json() as { blockId: string | null };
    expect(body.blockId).not.toBeNull(); // same bbox → IoU = 1
  });

  it('POST /selections on uploaded doc → blockId is null', async () => {
    const { app } = await import('../../app.js');
    const { docId, cookie } = await setupUserAndDoc('uploaded');

    const req = new Request(`http://localhost/api/documents/${docId}/selections`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ page: 1, rects: [sampleRect], selectedText: 'test' }),
    });
    const res = await app.fetch(req);
    expect(res.status).toBe(201);
    const body = await res.json() as { blockId: null };
    expect(body.blockId).toBeNull();
  });

  it('DELETE selection → 204, then GET returns empty', async () => {
    const { app } = await import('../../app.js');
    const { docId, cookie } = await setupUserAndDoc();

    // Create
    const createRes = await app.fetch(
      new Request(`http://localhost/api/documents/${docId}/selections`, {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ page: 1, rects: [sampleRect], selectedText: 'delete me' }),
      }),
    );
    const { id } = await createRes.json() as { id: string };

    // Delete
    const delRes = await app.fetch(
      new Request(`http://localhost/api/documents/${docId}/selections/${id}`, {
        method: 'DELETE',
        headers: { cookie },
      }),
    );
    expect(delRes.status).toBe(204);

    // GET should show empty
    const listRes = await app.fetch(
      new Request(`http://localhost/api/documents/${docId}/selections`, {
        headers: { cookie },
      }),
    );
    const { items } = await listRes.json() as { items: unknown[] };
    expect(items).toHaveLength(0);
  });
});
