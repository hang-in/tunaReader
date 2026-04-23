import { describe, it, expect, beforeEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { createDb, users, documents, documentChunks } from '../index.js';
import { upsertVector, searchVector } from '../vec.js';
import { upsertFts, searchFts } from '../fts.js';
import { randomUUID } from 'node:crypto';

const __dirname = dirname(fileURLToPath(import.meta.url));
const migrationsFolder = resolve(__dirname, '../../migrations');

function createTestDb() {
  const db = createDb(':memory:');
  migrate(db, { migrationsFolder });
  return db;
}

type TestDb = ReturnType<typeof createTestDb>;

function seedData(db: TestDb) {
  const userId = randomUUID();
  const docId = randomUUID();
  const chunkId = randomUUID();
  const now = Date.now();

  db.insert(users).values({ id: userId, email: `${userId}@test.com`, createdAt: now }).run();
  db.insert(documents).values({
    id: docId, userId, originalFilename: 'test.pdf',
    byteSize: 100, sha256: 'a'.repeat(64), storedPath: '/tmp/test.pdf',
    status: 'uploaded', createdAt: now,
  }).run();
  db.insert(documentChunks).values({
    id: chunkId, documentId: docId, chunkIndex: 0, sectionPath: 'intro',
    mdOffsetStart: 0, mdOffsetEnd: 100, pageStart: 1, pageEnd: 1,
    text: 'hello world', tokenCount: 2, blockIdsJson: '[]', createdAt: now,
  }).run();

  return { userId, docId, chunkId };
}

describe('sqlite-vec smoke tests', () => {
  let db: TestDb;

  beforeEach(() => {
    db = createTestDb();
  });

  it('loads sqlite-vec and does vector upsert/search', () => {
    const { docId, chunkId } = seedData(db);

    const vec = new Float32Array(1024).fill(0);
    vec[0] = 1;
    upsertVector(db.raw, chunkId, vec);

    const hits = searchVector(db.raw, vec, docId, 5);
    expect(hits.length).toBe(1);
    expect(hits[0].chunkId).toBe(chunkId);
    expect(hits[0].distance).toBeCloseTo(0, 5);
  });

  it('vector upsert is idempotent (ON CONFLICT UPDATE)', () => {
    const { docId, chunkId } = seedData(db);

    const vec1 = new Float32Array(1024).fill(0);
    vec1[0] = 1;
    upsertVector(db.raw, chunkId, vec1);
    upsertVector(db.raw, chunkId, vec1);

    const hits = searchVector(db.raw, vec1, docId, 5);
    expect(hits.length).toBe(1);
  });
});

describe('FTS5 smoke tests', () => {
  let db: TestDb;

  beforeEach(() => {
    db = createTestDb();
  });

  it('inserts and searches FTS5', () => {
    const { docId, chunkId } = seedData(db);

    upsertFts(db.raw, chunkId, '금융 보고서 현금흐름');
    const hits = searchFts(db.raw, '현금흐름', docId, 5);
    expect(hits.length).toBe(1);
    expect(hits[0].chunkId).toBe(chunkId);
  });

  it('returns empty on no match', () => {
    const { docId, chunkId } = seedData(db);

    upsertFts(db.raw, chunkId, '금융 보고서');
    const hits = searchFts(db.raw, '인공지능', docId, 5);
    expect(hits.length).toBe(0);
  });
});
