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

const testDataDir = join(tmpdir(), `tunareader-delete-test-${randomBytes(4).toString('hex')}`);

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

describe('DELETE /api/documents/:id', () => {
  it('deletes own document and cascades related rows', async () => {
    const { nanoid } = await import('nanoid');
    const { users, documents, parseJobs } = await import('@tunareader/db');
    const { buildSessionCookie, createSession } = await import('../../auth/session.js');
    const { app } = await import('../../app.js');

    const userId = nanoid(21);
    const now = Date.now();
    testDb.insert(users).values({ id: userId, email: 'delete1@example.com', createdAt: now }).run();

    const docId = nanoid(21);
    testDb.insert(documents).values({
      id: docId,
      userId,
      originalFilename: 'test.pdf',
      byteSize: 100,
      sha256: randomBytes(32).toString('hex'),
      storedPath: '/tmp/nonexistent.pdf',
      status: 'uploaded',
      createdAt: now,
    }).run();

    const jobId = nanoid(21);
    testDb.insert(parseJobs).values({
      id: jobId,
      documentId: docId,
      status: 'queued',
      attempts: 0,
      createdAt: now,
    }).run();

    const sessionId = createSession(userId, undefined, undefined);
    const cookieValue = buildSessionCookie(sessionId).split(';')[0].split('=').slice(1).join('=');

    const req = new Request(`http://localhost/api/documents/${docId}`, {
      method: 'DELETE',
      headers: { cookie: `tunareader_session=${cookieValue}` },
    });
    const res = await app.fetch(req);
    expect(res.status).toBe(204);

    const docCount = testDb.raw.prepare('SELECT COUNT(*) as c FROM documents WHERE id = ?').get(docId) as { c: number };
    expect(docCount.c).toBe(0);

    const jobCount = testDb.raw.prepare('SELECT COUNT(*) as c FROM parse_jobs WHERE document_id = ?').get(docId) as { c: number };
    expect(jobCount.c).toBe(0);
  });

  it('cleans up virtual table orphans on delete', async () => {
    const { nanoid } = await import('nanoid');
    const { users, documents, documentChunks } = await import('@tunareader/db');
    const { buildSessionCookie, createSession } = await import('../../auth/session.js');
    const { app } = await import('../../app.js');

    const userId = nanoid(21);
    const now = Date.now();
    testDb.insert(users).values({ id: userId, email: 'delete2@example.com', createdAt: now }).run();

    const docId = nanoid(21);
    testDb.insert(documents).values({
      id: docId,
      userId,
      originalFilename: 'chunks.pdf',
      byteSize: 100,
      sha256: randomBytes(32).toString('hex'),
      storedPath: '/tmp/nonexistent.pdf',
      status: 'parsed',
      createdAt: now,
    }).run();

    const chunkId = nanoid(21);
    testDb.insert(documentChunks).values({
      id: chunkId,
      documentId: docId,
      chunkIndex: 0,
      sectionPath: '',
      mdOffsetStart: 0,
      mdOffsetEnd: 10,
      pageStart: 1,
      pageEnd: 1,
      text: 'hello',
      tokenCount: 1,
      blockIdsJson: '[]',
      createdAt: now,
    }).run();

    const emb = Buffer.from(new Float32Array(1024).buffer);
    testDb.raw.prepare('INSERT INTO chunks_vec(chunk_id, embedding) VALUES (?, ?)').run(chunkId, emb);
    testDb.raw.prepare('INSERT INTO chunks_fts(chunk_id, tokens) VALUES (?, ?)').run(chunkId, 'hello');

    const sessionId = createSession(userId, undefined, undefined);
    const cookieValue = buildSessionCookie(sessionId).split(';')[0].split('=').slice(1).join('=');

    const req = new Request(`http://localhost/api/documents/${docId}`, {
      method: 'DELETE',
      headers: { cookie: `tunareader_session=${cookieValue}` },
    });
    const res = await app.fetch(req);
    expect(res.status).toBe(204);

    const vecCount = testDb.raw.prepare('SELECT COUNT(*) as c FROM chunks_vec WHERE chunk_id = ?').get(chunkId) as { c: number };
    expect(vecCount.c).toBe(0);

    const ftsCount = testDb.raw.prepare('SELECT COUNT(*) as c FROM chunks_fts WHERE chunk_id = ?').get(chunkId) as { c: number };
    expect(ftsCount.c).toBe(0);
  });

  it('returns 404 when deleting another users document', async () => {
    const { nanoid } = await import('nanoid');
    const { users, documents } = await import('@tunareader/db');
    const { buildSessionCookie, createSession } = await import('../../auth/session.js');
    const { app } = await import('../../app.js');

    const userA = nanoid(21);
    const userB = nanoid(21);
    const now = Date.now();
    testDb.insert(users).values([
      { id: userA, email: 'userA@example.com', createdAt: now },
      { id: userB, email: 'userB@example.com', createdAt: now },
    ]).run();

    const docId = nanoid(21);
    testDb.insert(documents).values({
      id: docId,
      userId: userA,
      originalFilename: 'other.pdf',
      byteSize: 100,
      sha256: randomBytes(32).toString('hex'),
      storedPath: '/tmp/other.pdf',
      status: 'uploaded',
      createdAt: now,
    }).run();

    const sessionId = createSession(userB, undefined, undefined);
    const cookieValue = buildSessionCookie(sessionId).split(';')[0].split('=').slice(1).join('=');

    const req = new Request(`http://localhost/api/documents/${docId}`, {
      method: 'DELETE',
      headers: { cookie: `tunareader_session=${cookieValue}` },
    });
    const res = await app.fetch(req);
    expect(res.status).toBe(404);

    const docCount = testDb.raw.prepare('SELECT COUNT(*) as c FROM documents WHERE id = ?').get(docId) as { c: number };
    expect(docCount.c).toBe(1);
  });

  it('returns 404 for nonexistent document id', async () => {
    const { nanoid } = await import('nanoid');
    const { users } = await import('@tunareader/db');
    const { buildSessionCookie, createSession } = await import('../../auth/session.js');
    const { app } = await import('../../app.js');

    const userId = nanoid(21);
    testDb.insert(users).values({ id: userId, email: 'delete4@example.com', createdAt: Date.now() }).run();

    const sessionId = createSession(userId, undefined, undefined);
    const cookieValue = buildSessionCookie(sessionId).split(';')[0].split('=').slice(1).join('=');

    const req = new Request('http://localhost/api/documents/nonexistent_id_xyz', {
      method: 'DELETE',
      headers: { cookie: `tunareader_session=${cookieValue}` },
    });
    const res = await app.fetch(req);
    expect(res.status).toBe(404);
  });
});
