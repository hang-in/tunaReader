import { nanoid } from 'nanoid';
import { db } from '../db.js';
import { inviteCodes, users } from '@tunareader/db';
import { eq } from 'drizzle-orm';

export function redeemInviteCode(
  code: string,
  email: string,
): { userId: string } {
  const normalized = email.toLowerCase();

  const txn = db.raw.transaction((): { userId: string } => {
    const invite = db
      .select()
      .from(inviteCodes)
      .where(eq(inviteCodes.code, code))
      .get();

    if (!invite) throw Object.assign(new Error('not_found'), { status: 404 });
    if (invite.redeemedAt !== null)
      throw Object.assign(new Error('already_redeemed'), { status: 409 });
    if (invite.email.toLowerCase() !== normalized)
      throw Object.assign(new Error('email_mismatch'), { status: 400 });

    let user = db
      .select()
      .from(users)
      .where(eq(users.email, normalized))
      .get();

    if (!user) {
      const id = nanoid(21);
      const now = Date.now();
      user = db
        .insert(users)
        .values({ id, email: normalized, createdAt: now })
        .returning()
        .get();
    }

    const now = Date.now();
    db.update(inviteCodes)
      .set({ redeemedAt: now, redeemedBy: user.id })
      .where(eq(inviteCodes.code, code))
      .run();

    return { userId: user.id };
  });

  return txn();
}
