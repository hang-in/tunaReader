import { createDb } from '@tunareader/db';
import { inviteCodes } from '@tunareader/db';
import { customAlphabet } from 'nanoid';
import { resolve } from 'node:path';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const nanoidCode = customAlphabet('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 12);

const args = process.argv.slice(2);
const emailIdx = args.indexOf('--email');
const countIdx = args.indexOf('--count');

if (emailIdx < 0) {
  console.error('Usage: tsx scripts/admin-invite.ts --email <email> [--count <n>]');
  process.exit(1);
}

const email = args[emailIdx + 1];
if (!email) {
  console.error('--email value is required');
  process.exit(1);
}

const count = countIdx >= 0 ? parseInt(args[countIdx + 1] ?? '1', 10) : 1;

const dbPath = resolve(process.env['DB_PATH'] ?? './data/tunareader.db');
mkdirSync(dirname(dbPath), { recursive: true });

const db = createDb(dbPath);
const normalized = email.toLowerCase();
const now = Date.now();

for (let i = 0; i < count; i++) {
  const code = nanoidCode();
  db.insert(inviteCodes).values({ code, email: normalized, createdAt: now }).run();
  console.log(`${code}\t${normalized}`);
}

db.close();
