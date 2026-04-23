import { describe, it, expect, vi, beforeEach } from 'vitest';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { createDb } from '@tunareader/db';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { nanoid } from 'nanoid';

const __dirname = dirname(fileURLToPath(import.meta.url));
const migrationsFolder = resolve(__dirname, '../../../../../packages/db/migrations');

const testDataDir = join(tmpdir(), `tunareader-fallback-test-${randomBytes(4).toString('hex')}`);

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

vi.mock('../../sidecar/client.js', () => ({
  SidecarError: class SidecarError extends Error {},
  sidecarParse: vi.fn(),
}));

function createTestDb() {
  const dbPath = join(tmpdir(), `tunareader-fallback-test-${randomBytes(8).toString('hex')}.db`);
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

async function seedUserAndDoc(db: TestDb) {
  const { users, documents } = await import('@tunareader/db');
  const userId = nanoid(21);
  const docId = nanoid(21);
  const now = Date.now();
  db.insert(users).values({ id: userId, email: `${userId}@test.com`, createdAt: now }).run();
  db.insert(documents).values({
    id: docId, userId, originalFilename: 'test.pdf',
    byteSize: 100, sha256: 'a'.repeat(64), storedPath: '/tmp/test.pdf',
    status: 'uploaded', createdAt: now,
  }).run();
  return { userId, docId };
}

describe('Docling 폴백', () => {
  beforeEach(() => {
    testDb = createTestDb();
    vi.clearAllMocks();
  });

  it('Marker 실패 → 다음 tick에서 Docling 재시도 → 성공', async () => {
    const { sidecarParse } = await import('../../sidecar/client.js');
    const { enqueueParseJob, getParseStatus } = await import('../../jobs/queue.js');
    const { ParseWorker } = await import('../../jobs/worker.js');
    const { documents } = await import('@tunareader/db');

    const { docId } = await seedUserAndDoc(testDb);

    const blocksPath = join(tmpdir(), `blocks-fallback-${randomBytes(4).toString('hex')}.json`);
    writeFileSync(blocksPath, JSON.stringify([
      { page: 1, block_type: 'text', bbox: { x0: 0, y0: 0, x1: 100, y1: 20 }, md_offset_start: 0, md_offset_end: 10, text_preview: 'hello' },
    ]));

    vi.mocked(sidecarParse)
      .mockRejectedValueOnce(new Error('marker boom'))
      .mockResolvedValueOnce({ status: 'succeeded', blocksPath, blocksCount: 1, tookMs: 50 });

    enqueueParseJob(testDb, { documentId: docId });
    const worker = new ParseWorker();

    // 1st tick: Marker 실패 → backend='docling', status='queued', attempts=1
    await (worker as unknown as { tick(): Promise<void> }).tick();

    const jobAfterFirstTick = getParseStatus(testDb, docId);
    expect(jobAfterFirstTick?.status).toBe('queued');
    expect(jobAfterFirstTick?.attempts).toBe(1);

    const docAfterFirstTick = testDb.select().from(documents).all().find((d) => d.id === docId);
    expect(docAfterFirstTick?.status).toBe('parsing');

    // 2nd tick: Docling 성공 → status='succeeded', doc='parsed'
    await (worker as unknown as { tick(): Promise<void> }).tick();

    const jobAfterSecondTick = getParseStatus(testDb, docId);
    expect(jobAfterSecondTick?.status).toBe('succeeded');

    const docAfterSecondTick = testDb.select().from(documents).all().find((d) => d.id === docId);
    expect(docAfterSecondTick?.status).toBe('parsed');

    expect(vi.mocked(sidecarParse)).toHaveBeenCalledTimes(2);
    const firstCall = vi.mocked(sidecarParse).mock.calls[0][0];
    const secondCall = vi.mocked(sidecarParse).mock.calls[1][0];
    expect(firstCall.backend).toBe('marker');
    expect(secondCall.backend).toBe('docling');
  });
});
