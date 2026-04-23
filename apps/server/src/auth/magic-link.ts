import { createHash, randomBytes } from 'node:crypto';
import { db } from '../db.js';
import { magicLinkTokens } from '@tunareader/db';
import { eq, and, isNull, gt } from 'drizzle-orm';
import { env } from '../env.js';
import { MAGIC_LINK_TTL_MS } from '@tunareader/shared';

export function generateToken(): { plain: string; hash: string } {
  const plain = randomBytes(32).toString('base64url');
  const hash = createHash('sha256').update(plain).digest('hex');
  return { plain, hash };
}

export function storeMagicLinkToken(userId: string, tokenHash: string): void {
  const now = Date.now();
  db.insert(magicLinkTokens)
    .values({
      tokenHash,
      userId,
      createdAt: now,
      expiresAt: now + MAGIC_LINK_TTL_MS,
    })
    .run();
}

export function buildMagicLinkUrl(plainToken: string): string {
  return `${env.APP_BASE_URL}/auth/callback?token=${encodeURIComponent(plainToken)}`;
}

export function verifyMagicLinkToken(
  plainToken: string,
): { userId: string } | null {
  const hash = createHash('sha256').update(plainToken).digest('hex');
  const now = Date.now();

  const row = db
    .select()
    .from(magicLinkTokens)
    .where(
      and(
        eq(magicLinkTokens.tokenHash, hash),
        isNull(magicLinkTokens.usedAt),
        gt(magicLinkTokens.expiresAt, now),
      ),
    )
    .get();

  if (!row) return null;

  db.update(magicLinkTokens)
    .set({ usedAt: now })
    .where(eq(magicLinkTokens.tokenHash, hash))
    .run();

  return { userId: row.userId };
}
