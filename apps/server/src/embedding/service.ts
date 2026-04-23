import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import {
  documentChunks,
  documentBlocks,
  upsertVector,
  deleteVectorsByDoc,
  upsertFts,
  deleteFtsByDoc,
} from '@tunareader/db';
import type { Db } from '@tunareader/db';
import { env } from '../env.js';
import { sidecarTokenize, sidecarEmbed } from '../sidecar/client.js';
import { getDocumentById } from '../documents/service.js';
import { chunkMarkdown } from '../chunking/markdown-chunker.js';
import type { BlockRef, ChunkResult } from '../chunking/markdown-chunker.js';

function batchBy<T>(arr: T[], size: number): T[][] {
  const batches: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    batches.push(arr.slice(i, i + size));
  }
  return batches;
}

export async function runEmbedJob(
  db: Db,
  opts: { documentId: string },
): Promise<void> {
  const doc = getDocumentById(opts.documentId);
  if (!doc) throw new Error('document_not_found');
  if (doc.status !== 'parsed') throw new Error('document_not_parsed');

  const mdPath = path.join(env.DATA_DIR, 'pdfs', doc.userId, doc.id, 'parsed', 'markdown.md');
  const markdown = await readFile(mdPath, 'utf8');

  const rawBlocks = db.select().from(documentBlocks).where(eq(documentBlocks.documentId, doc.id)).all();
  const blocks: BlockRef[] = rawBlocks.map((b) => ({
    id: b.id,
    mdOffsetStart: b.mdOffsetStart,
    mdOffsetEnd: b.mdOffsetEnd,
    page: b.page,
  }));

  // 기존 청크·벡터·FTS 삭제
  deleteVectorsByDoc(db.raw, doc.id);
  deleteFtsByDoc(db.raw, doc.id);
  db.delete(documentChunks).where(eq(documentChunks.documentId, doc.id)).run();

  // 청킹
  const tokenizeSignal = AbortSignal.timeout(60_000);
  const chunks: ChunkResult[] = await chunkMarkdown(markdown, blocks, {
    targetTokens: env.CHUNK_TARGET_TOKENS,
    overlapTokens: env.CHUNK_OVERLAP_TOKENS,
    tokenize: async (text) => {
      const tokens = await sidecarTokenize(text, tokenizeSignal);
      return tokens.split(/\s+/).filter(Boolean).length;
    },
  });

  if (chunks.length === 0) return;

  // 청크 ID 할당 + document_chunks INSERT
  const chunkIds: string[] = chunks.map(() => nanoid(21));
  const now = Date.now();
  db.raw.transaction(() => {
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      db.raw
        .prepare(
          `INSERT INTO document_chunks
           (id, document_id, chunk_index, section_path, md_offset_start, md_offset_end,
            page_start, page_end, text, token_count, block_ids_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          chunkIds[i],
          doc.id,
          c.chunkIndex,
          c.sectionPath,
          c.mdOffsetStart,
          c.mdOffsetEnd,
          c.pageStart,
          c.pageEnd,
          c.text,
          c.tokenCount,
          JSON.stringify(c.blockIds),
          now,
        );
    }
  })();

  const embedSignal = AbortSignal.timeout(120_000);

  // FTS 삽입 (배치 토큰화)
  const batches = batchBy(
    chunks.map((c, i) => ({ chunk: c, id: chunkIds[i] })),
    env.EMBED_BATCH_SIZE,
  );

  for (const batch of batches) {
    const tokensArr = await Promise.all(
      batch.map((item) => sidecarTokenize(item.chunk.text, embedSignal)),
    );
    db.raw.transaction(() => {
      for (let i = 0; i < batch.length; i++) {
        upsertFts(db.raw, batch[i].id, tokensArr[i]);
      }
    })();
  }

  // 임베딩 (배치)
  for (const batch of batches) {
    const { vectors } = await sidecarEmbed(
      batch.map((item) => item.chunk.text),
      embedSignal,
    );
    db.raw.transaction(() => {
      for (let i = 0; i < batch.length; i++) {
        upsertVector(db.raw, batch[i].id, vectors[i]);
      }
    })();
  }
}
