import { z } from 'zod';

export const MAGIC_LINK_TTL_MS = 15 * 60 * 1000;

export const MagicLinkRequest = z.object({
  email: z.string().email(),
});

export const InviteRedeem = z.object({
  code: z.string().min(1),
  email: z.string().email(),
});

export type MagicLinkRequest = z.infer<typeof MagicLinkRequest>;
export type InviteRedeem = z.infer<typeof InviteRedeem>;
