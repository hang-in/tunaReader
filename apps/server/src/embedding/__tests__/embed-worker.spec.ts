import { describe, it, expect, vi, beforeEach } from 'vitest';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { writeFileSync, mkdirSync } from 'node:fs';
import { createDb } from '@tunareader/db';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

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
    SMTP_HOST: 'smtp.example.com',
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

function createTestDb() {
  const dbPath = join(tmpdir(), `tunareader-embed-test-${randomBytes(8).toString('hex')}.db`);
  const db = createDb(dbPath);
  migrate(db, { migrationsFolder });
  return db;
}

type TestDb = ReturnType<typeof createTestDb>;

const FIXED_USER_ID = 'usr';

// Creates user+document rows in DB and writes markdown file at the path the service expects
async function seedParsedDoc(db: TestDb, docId: string) {
  const { users, documents } = await import('@tunareader/db');
  const now = Date.now();
  db.insert(users).values({ id: FIXED_USER_ID, email: `${FIXED_USER_ID}@test.com`, createdAt: now }).run();
  db.insert(documents).values({
    id: docId, userId: FIXED_USER_ID, originalFilename: 'test.pdf',
    byteSize: 100, sha256: 'a'.repeat(64), storedPath: '/tmp/test.pdf',
    status: 'parsed', createdAt: now,
  }).run();
  const parsedDir = join(tmpdir(), 'pdfs', FIXED_USER_ID, docId, 'parsed');
  mkdirSync(parsedDir, { recursive: true });
  writeFileSync(join(parsedDir, 'markdown.md'), '# Test\n\nHello world content here.');
}

describe('embed job service', () => {
  let db: TestDb;

  beforeEach(() => {
    db = createTestDb();
    vi.resetModules();
  });

  it('success path: sidecar mocked → resolves without error', async () => {
    const docId = `doc-${randomBytes(4).toString('hex')}`;
    await seedParsedDoc(db, docId);

    vi.doMock('../../sidecar/client.js', () => ({
      sidecarTokenize: vi.fn().mockResolvedValue('hello world'),
      sidecarEmbed: vi.fn().mockResolvedValue({ vectors: [new Array(1024).fill(0.1)], dim: 1024 }),
      SidecarError: class SidecarError extends Error {},
    }));
    vi.doMock('../../documents/service.js', () => ({
      getDocumentById: () => ({
        id: docId,
        userId: 'usr',
        storedPath: '/tmp/test.pdf',
        status: 'parsed',
      }),
    }));

    const { runEmbedJob } = await import('../service.js');
    await expect(runEmbedJob(db, { documentId: docId })).resolves.toBeUndefined();
  });

  it('sidecar failure → throws document_not_found when doc missing', async () => {
    vi.doMock('../../documents/service.js', () => ({
      getDocumentById: () => null,
    }));
    const { runEmbedJob } = await import('../service.js');
    await expect(runEmbedJob(db, { documentId: 'nonexistent' })).rejects.toThrow('document_not_found');
  });
});
