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
    SMTP_HOST: 'smtp.ethereal.email',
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

function createTestDb() {
  const dbPath = join(tmpdir(), `tunareader-queue-test-${randomBytes(8).toString('hex')}.db`);
  const db = createDb(dbPath);
  migrate(db, { migrationsFolder });
  return db;
}

type TestDb = ReturnType<typeof createTestDb>;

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

describe('parse job queue', () => {
  let testDb: TestDb;

  beforeEach(() => {
    testDb = createTestDb();
  });

  it('enqueue → claim → markSucceeded transition', async () => {
    const { enqueueParseJob, claimNextJob, markSucceeded, getParseStatus } = await import('../queue.js');
    const { docId } = await seedUserAndDoc(testDb);

    enqueueParseJob(testDb, { documentId: docId });
    const job = claimNextJob(testDb);
    expect(job).not.toBeNull();
    expect(job!.documentId).toBe(docId);

    markSucceeded(testDb, job!.id);
    const status = getParseStatus(testDb, docId);
    expect(status?.status).toBe('succeeded');
  });

  it('markFailed(retry=true) → status=queued, attempts incremented', async () => {
    const { enqueueParseJob, claimNextJob, markFailed, getParseStatus } = await import('../queue.js');
    const { docId } = await seedUserAndDoc(testDb);

    enqueueParseJob(testDb, { documentId: docId });
    const job = claimNextJob(testDb);
    expect(job).not.toBeNull();

    markFailed(testDb, job!.id, 'network error', true);
    const status = getParseStatus(testDb, docId);
    expect(status?.status).toBe('queued');
    expect(status?.attempts).toBe(1);
    expect(status?.lastError).toBe('network error');
  });

  it('markFailed(retry=false) → status=failed', async () => {
    const { enqueueParseJob, claimNextJob, markFailed, getParseStatus } = await import('../queue.js');
    const { docId } = await seedUserAndDoc(testDb);

    enqueueParseJob(testDb, { documentId: docId });
    const job = claimNextJob(testDb);
    expect(job).not.toBeNull();

    markFailed(testDb, job!.id, 'fatal error', false);
    const status = getParseStatus(testDb, docId);
    expect(status?.status).toBe('failed');
    expect(status?.attempts).toBe(1);
  });

  it('reenqueueStuck: processing → queued, attempts preserved', async () => {
    const { enqueueParseJob, claimNextJob, reenqueueStuck, getParseStatus } = await import('../queue.js');
    const { docId } = await seedUserAndDoc(testDb);

    enqueueParseJob(testDb, { documentId: docId });
    const job = claimNextJob(testDb);
    expect(job).not.toBeNull();
    // Job is now 'processing' (claimNextJob sets it)

    const recovered = reenqueueStuck(testDb);
    expect(recovered).toBe(1);

    const status = getParseStatus(testDb, docId);
    expect(status?.status).toBe('queued');
    expect(status?.attempts).toBe(0);
  });
});
