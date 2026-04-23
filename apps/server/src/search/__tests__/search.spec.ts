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
const testDataDir = join(tmpdir(), `tunareader-search-test-${randomBytes(4).toString('hex')}`);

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
    EMBED_JOB_RETRY_MAX: 2,
    EMBED_BATCH_SIZE: 32,
    CHUNK_TARGET_TOKENS: 300,
    CHUNK_OVERLAP_TOKENS: 50,
    SQLITE_VEC_EXT_PATH: undefined,
    LOG_LEVEL: 'silent',
    SEARCH_RRF_K: 60,
  },
}));

vi.mock('../../logger.js', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));

vi.mock('../../auth/mailer.js', () => ({
  sendMagicLinkEmail: vi.fn().mockResolvedValue(undefined),
}));

const mockHybridSearch = vi.fn();
vi.mock('../service.js', () => ({
  hybridSearch: (...args: unknown[]) => mockHybridSearch(...args),
}));

function createTestDb() {
  const dbPath = join(tmpdir(), `tunareader-search-test-${randomBytes(8).toString('hex')}.db`);
  const db = createDb(dbPath);
  migrate(db, { migrationsFolder });
  return db;
}

let testDb: ReturnType<typeof createTestDb>;

vi.mock('../../db.js', () => ({
  get db() { return testDb; },
  closeDb: vi.fn(),
}));

async function setupParsedDoc(embedded = false) {
  const { users, documents } = await import('@tunareader/db');
  const { buildSessionCookie, createSession } = await import('../../auth/session.js');

  const userId = nanoid(21);
  const docId = nanoid(21);
  const now = Date.now();
  testDb.insert(users).values({ id: userId, email: `${userId}@test.com`, createdAt: now }).run();
  testDb.insert(documents).values({
    id: docId, userId, originalFilename: 'test.pdf',
    byteSize: 100, sha256: 'a'.repeat(64), storedPath: '/tmp/test.pdf',
    status: 'parsed', createdAt: now,
  }).run();
  if (embedded) {
    testDb.raw
      .prepare(
        `INSERT INTO embed_jobs (id, document_id, status, attempts, created_at) VALUES (?, ?, 'succeeded', 1, ?)`,
      )
      .run(nanoid(21), docId, now);
  }
  const sessionId = createSession(userId, undefined, undefined);
  const cookie = `tunareader_session=${buildSessionCookie(sessionId).split(';')[0].split('=').slice(1).join('=')}`;
  return { userId, docId, cookie };
}

async function setupUploadedDoc() {
  const { users, documents } = await import('@tunareader/db');
  const { buildSessionCookie, createSession } = await import('../../auth/session.js');
  const userId = nanoid(21);
  const docId = nanoid(21);
  const now = Date.now();
  testDb.insert(users).values({ id: userId, email: `${userId}@test.com`, createdAt: now }).run();
  testDb.insert(documents).values({
    id: docId, userId, originalFilename: 'test.pdf',
    byteSize: 100, sha256: 'a'.repeat(64), storedPath: '/tmp/test.pdf',
    status: 'uploaded', createdAt: now,
  }).run();
  const sessionId = createSession(userId, undefined, undefined);
  const cookie = `tunareader_session=${buildSessionCookie(sessionId).split(';')[0].split('=').slice(1).join('=')}`;
  return { userId, docId, cookie };
}

const searchBody = JSON.stringify({ query: '테스트 쿼리' });

describe('search routes', () => {
  beforeEach(() => {
    testDb = createTestDb();
    vi.clearAllMocks();
  });

  it('parsed + embedded 문서 → 200 + items 구조', async () => {
    const { app } = await import('../../app.js');
    const { docId, cookie } = await setupParsedDoc(true);

    mockHybridSearch.mockResolvedValue({
      items: [
        {
          chunkId: 'chunk1',
          score: 0.9,
          pageStart: 1,
          pageEnd: 1,
          sectionPath: '소개',
          textPreview: '테스트 내용입니다.',
          blockIds: [],
          bm25Rank: 1,
          vecRank: 1,
        },
      ],
      took: { tokenizeMs: 10, embedMs: 20, ftsMs: 5, vecMs: 5, fuseMs: 1, totalMs: 41 },
    });

    const req = new Request(`http://localhost/api/documents/${docId}/search`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: searchBody,
    });
    const res = await app.fetch(req);
    expect(res.status).toBe(200);
    const body = await res.json() as { items: unknown[]; took: unknown };
    expect(Array.isArray(body.items)).toBe(true);
    expect(body.items).toHaveLength(1);
    expect(body.took).toBeDefined();
  });

  it('parsed이지만 not_embedded → 409', async () => {
    const { app } = await import('../../app.js');
    const { docId, cookie } = await setupParsedDoc(false);

    const req = new Request(`http://localhost/api/documents/${docId}/search`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: searchBody,
    });
    const res = await app.fetch(req);
    expect(res.status).toBe(409);
    const body = await res.json() as { error: string };
    expect(body.error).toBe('not_embedded');
  });

  it('not_parsed 문서 → 409', async () => {
    const { app } = await import('../../app.js');
    const { docId, cookie } = await setupUploadedDoc();

    const req = new Request(`http://localhost/api/documents/${docId}/search`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: searchBody,
    });
    const res = await app.fetch(req);
    expect(res.status).toBe(409);
    const body = await res.json() as { error: string };
    expect(body.error).toBe('not_parsed');
  });

  it('존재하지 않는 문서 → 404', async () => {
    const { app } = await import('../../app.js');
    const { buildSessionCookie, createSession } = await import('../../auth/session.js');
    const { users } = await import('@tunareader/db');
    const userId = nanoid(21);
    testDb.insert(users).values({ id: userId, email: `${userId}@test.com`, createdAt: Date.now() }).run();
    const sessionId = createSession(userId, undefined, undefined);
    const cookie = `tunareader_session=${buildSessionCookie(sessionId).split(';')[0].split('=').slice(1).join('=')}`;

    const req = new Request('http://localhost/api/documents/nonexistent-doc-id/search', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: searchBody,
    });
    const res = await app.fetch(req);
    expect(res.status).toBe(404);
  });
});
