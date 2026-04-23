import { createDb } from '@tunareader/db';
import { resolve } from 'node:path';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { env } from './env.js';

const dbPath = resolve(env.DB_PATH);
mkdirSync(dirname(dbPath), { recursive: true });

export const db = createDb({ path: dbPath, vecExtPath: env.SQLITE_VEC_EXT_PATH });

export function closeDb(): void {
  db.close();
}
