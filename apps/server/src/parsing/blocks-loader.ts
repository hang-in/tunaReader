import { readFile } from 'node:fs/promises';
import { eq } from 'drizzle-orm';
import { documentBlocks } from '@tunareader/db';
import type { Db } from '@tunareader/db';
import { nanoid } from 'nanoid';
import { logger } from '../logger.js';

interface RawBlock {
  page: number;
  block_type: string;
  bbox: { x0: number; y0: number; x1: number; y1: number };
  md_offset_start: number;
  md_offset_end: number;
  heading_level?: number;
  text_preview: string;
}

export async function loadBlocksIntoDb(
  db: Db,
  documentId: string,
  blocksPath: string,
): Promise<number> {
  const text = await readFile(blocksPath, 'utf8');
  const raw = JSON.parse(text) as RawBlock[];

  // Delete existing blocks (re-parse scenario)
  db.delete(documentBlocks).where(eq(documentBlocks.documentId, documentId)).run();

  db.raw.transaction(() => {
    for (const b of raw) {
      db.insert(documentBlocks).values({
        id: nanoid(21),
        documentId,
        page: b.page,
        blockType: b.block_type as typeof documentBlocks.$inferInsert['blockType'],
        bboxJson: JSON.stringify(b.bbox),
        mdOffsetStart: b.md_offset_start,
        mdOffsetEnd: b.md_offset_end,
        headingLevel: b.heading_level ?? null,
        textPreview: (b.text_preview ?? '').slice(0, 200),
      }).run();
    }
  })();

  logger.info({ documentId, count: raw.length }, 'blocks loaded into DB');
  return raw.length;
}
