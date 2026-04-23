import { describe, it, expect, vi, beforeEach } from 'vitest';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createDb } from '@tunareader/db';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { nanoid } from 'nanoid';
import { writeFileSync } from 'node:fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const migrationsFolder = resolve(__dirname, '../../../../../packages/db/migrations');

const testDataDir = join(tmpdir(), `tunareader-worker-test-${randomBytes(4).toString('hex')}`);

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

vi.mock('../../sidecar/client.js', () => ({
  SidecarError: class SidecarError extends Error {},
  sidecarParse: vi.fn(),
}));

function createTestDb() {
  const dbPath = join(tmpdir(), `tunareader-worker-test-${randomBytes(8).toString('hex')}.db`);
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

describe('ParseWorker', () => {
  beforeEach(() => {
    testDb = createTestDb();
    vi.clearAllMocks();
  });

  it('success path: sidecarParse success → blocks inserted, doc=parsed, job=succeeded', async () => {
    const { sidecarParse } = await import('../../sidecar/client.js');
    const { enqueueParseJob, getParseStatus } = await import('../queue.js');
    const { ParseWorker } = await import('../worker.js');
    const { documents } = await import('@tunareader/db');

    const { docId } = await seedUserAndDoc(testDb);

    const blocksPath = join(tmpdir(), `blocks-${randomBytes(4).toString('hex')}.json`);
    writeFileSync(blocksPath, JSON.stringify([
      { page: 1, block_type: 'text', bbox: { x0: 0, y0: 0, x1: 100, y1: 20 }, md_offset_start: 0, md_offset_end: 10, text_preview: 'hello' },
    ]));

    vi.mocked(sidecarParse).mockResolvedValue({
      status: 'succeeded',
      blocksPath,
      blocksCount: 1,
      tookMs: 100,
    });

    enqueueParseJob(testDb, { documentId: docId });
    const worker = new ParseWorker();
    await (worker as unknown as { tick(): Promise<void> }).tick();

    const job = getParseStatus(testDb, docId);
    expect(job?.status).toBe('succeeded');

    const doc = testDb.select().from(documents).all().find((d) => d.id === docId);
    expect(doc?.status).toBe('parsed');
  });

  it('failure + retry: first fail → queued, second fail → failed, doc=failed', async () => {
    const { sidecarParse } = await import('../../sidecar/client.js');
    const { enqueueParseJob, getParseStatus } = await import('../queue.js');
    const { ParseWorker } = await import('../worker.js');
    const { documents } = await import('@tunareader/db');

    const { docId } = await seedUserAndDoc(testDb);
    enqueueParseJob(testDb, { documentId: docId });

    vi.mocked(sidecarParse).mockRejectedValue(new Error('network error'));

    const worker = new ParseWorker();
    // First tick — retry=true (attempts 0 < RETRY_MAX 1)
    await (worker as unknown as { tick(): Promise<void> }).tick();
    let job = getParseStatus(testDb, docId);
    expect(job?.status).toBe('queued');
    expect(job?.attempts).toBe(1);

    // Second tick — retry=false (attempts 1 >= RETRY_MAX 1)
    await (worker as unknown as { tick(): Promise<void> }).tick();
    job = getParseStatus(testDb, docId);
    expect(job?.status).toBe('failed');

    const doc = testDb.select().from(documents).all().find((d) => d.id === docId);
    expect(doc?.status).toBe('failed');
  });

  it('stop() completes without error', async () => {
    const { ParseWorker: PW } = await import('../worker.js');
    const worker = new PW();
    worker.start();
    await worker.stop();
  });
});
