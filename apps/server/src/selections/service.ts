import { eq, and } from 'drizzle-orm';
import { userSelections, documentBlocks } from '@tunareader/db';
import type { Db } from '@tunareader/db';
import { nanoid } from 'nanoid';
import { unionRects, iou } from './bbox.js';

interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface CreateOpts {
  documentId: string;
  userId: string;
  page: number;
  rects: Rect[];
  selectedText: string;
  docStatus: string;
}

export interface SelectionRecord {
  id: string;
  documentId: string;
  userId: string;
  page: number;
  rects: Rect[];
  selectedText: string;
  blockId: string | null;
  createdAt: number;
}

export function createSelection(db: Db, opts: CreateOpts): SelectionRecord {
  const union = unionRects(opts.rects);
  const bboxData = { rects: opts.rects, union };

  let blockId: string | null = null;
  if (opts.docStatus === 'parsed') {
    blockId = findBestMatchingBlock(db, opts.documentId, opts.page, union);
  }

  const row = db
    .insert(userSelections)
    .values({
      id: nanoid(21),
      documentId: opts.documentId,
      userId: opts.userId,
      page: opts.page,
      bboxJson: JSON.stringify(bboxData),
      selectedText: opts.selectedText,
      blockId,
      createdAt: Date.now(),
    })
    .returning()
    .get();

  return rowToRecord(row);
}

export function listSelections(
  db: Db,
  documentId: string,
  userId: string,
  page?: number,
): SelectionRecord[] {
  const rows = db
    .select()
    .from(userSelections)
    .where(
      and(
        eq(userSelections.documentId, documentId),
        eq(userSelections.userId, userId),
      ),
    )
    .all();

  const filtered = page !== undefined ? rows.filter((r) => r.page === page) : rows;
  return filtered.map(rowToRecord);
}

export function deleteSelection(
  db: Db,
  selId: string,
  userId: string,
): boolean {
  const result = db
    .delete(userSelections)
    .where(and(eq(userSelections.id, selId), eq(userSelections.userId, userId)))
    .run();
  return result.changes > 0;
}

export function findBestMatchingBlock(
  db: Db,
  documentId: string,
  page: number,
  bboxUnion: Rect,
): string | null {
  const blocks = db
    .select()
    .from(documentBlocks)
    .where(
      and(
        eq(documentBlocks.documentId, documentId),
        eq(documentBlocks.page, page),
      ),
    )
    .all();

  let bestId: string | null = null;
  let bestIou = 0;
  for (const b of blocks) {
    const bb = JSON.parse(b.bboxJson) as Rect;
    const score = iou(bboxUnion, bb);
    if (score > bestIou) {
      bestIou = score;
      bestId = b.id;
    }
  }
  return bestIou > 0.1 ? bestId : null;
}

function rowToRecord(row: typeof userSelections.$inferSelect): SelectionRecord {
  const bboxData = JSON.parse(row.bboxJson) as { rects: Rect[]; union: Rect };
  return {
    id: row.id,
    documentId: row.documentId,
    userId: row.userId,
    page: row.page,
    rects: bboxData.rects ?? [],
    selectedText: row.selectedText,
    blockId: row.blockId ?? null,
    createdAt: row.createdAt,
  };
}
