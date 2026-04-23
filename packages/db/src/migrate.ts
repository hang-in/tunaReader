import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import Database from 'better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { drizzle } from 'drizzle-orm/better-sqlite3';

const dbPath = resolve(process.env['DB_PATH'] ?? '../../data/tunareader.db');
mkdirSync(dirname(dbPath), { recursive: true });

const __dirname = dirname(fileURLToPath(import.meta.url));
const migrationsFolder = resolve(__dirname, '../migrations');

const sqlite = new Database(dbPath);
sqlite.pragma('journal_mode = WAL');
sqlite.pragma('foreign_keys = ON');

// sqlite-vec 확장 로드 (vec0 가상 테이블 마이그레이션에 필요)
try {
  const vecExtPath = process.env['SQLITE_VEC_EXT_PATH'];
  if (vecExtPath) {
    sqlite.loadExtension(vecExtPath);
  } else {
    const require = createRequire(import.meta.url);
    const sqliteVec = require('sqlite-vec') as { load(db: Database.Database): void };
    sqliteVec.load(sqlite);
  }
} catch (err) {
  console.warn(`sqlite-vec 로드 실패 (vec0 마이그레이션이 건너뛰어질 수 있음): ${err}`);
}

const db = drizzle(sqlite);
migrate(db, { migrationsFolder });

sqlite.close();
console.log(`Migrations applied to ${dbPath}`);
