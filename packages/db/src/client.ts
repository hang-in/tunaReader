import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { createRequire } from 'node:module';
import * as schema from './schema.js';

export type DbSchema = typeof schema;
export type Db = BetterSQLite3Database<DbSchema> & { close(): void; raw: Database.Database };

export class SqliteVecLoadError extends Error {}

export interface CreateDbOptions {
  path: string;
  vecExtPath?: string;
}

export function createDb(pathOrOpts: string | CreateDbOptions): Db {
  const opts = typeof pathOrOpts === 'string' ? { path: pathOrOpts } : pathOrOpts;
  const sqlite = new Database(opts.path);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');

  try {
    if (opts.vecExtPath) {
      sqlite.loadExtension(opts.vecExtPath);
    } else {
      // sqlite-vec npm 패키지가 플랫폼별 바이너리 제공
      const require = createRequire(import.meta.url);
      const sqliteVec = require('sqlite-vec') as { load(db: Database.Database): void };
      sqliteVec.load(sqlite);
    }
  } catch (err) {
    throw new SqliteVecLoadError(
      `Failed to load sqlite-vec: ${err}. Set SQLITE_VEC_EXT_PATH or install sqlite-vec npm package.`,
    );
  }

  const db = drizzle(sqlite, { schema });

  return Object.assign(db, {
    close() {
      sqlite.close();
    },
    raw: sqlite,
  });
}
