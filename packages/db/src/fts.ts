import type Database from 'better-sqlite3';

export interface FtsSearchHit {
  chunkId: string;
  rank: number;
}

export function upsertFts(db: Database.Database, chunkId: string, tokens: string): void {
  // FTS5 content=''는 INSERT만 허용. 재임베딩 시 deleteFtsByDoc 먼저 호출
  db.prepare(`INSERT INTO chunks_fts(chunk_id, tokens) VALUES (?, ?)`).run(chunkId, tokens);
}

export function deleteFtsByDoc(db: Database.Database, documentId: string): void {
  db.prepare(
    `DELETE FROM chunks_fts WHERE chunk_id IN (
       SELECT id FROM document_chunks WHERE document_id = ?
     )`,
  ).run(documentId);
}

export function searchFts(
  db: Database.Database,
  tokens: string,
  documentId: string,
  topK: number,
): FtsSearchHit[] {
  const rows = db
    .prepare(
      `SELECT f.chunk_id AS chunkId, bm25(chunks_fts) AS rank
       FROM chunks_fts f
       JOIN document_chunks c ON c.id = f.chunk_id
       WHERE chunks_fts MATCH ? AND c.document_id = ?
       ORDER BY rank ASC
       LIMIT ?`,
    )
    .all(tokens, documentId, topK) as FtsSearchHit[];
  return rows;
}
