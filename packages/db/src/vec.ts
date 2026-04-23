import type Database from 'better-sqlite3';

export interface VecSearchHit {
  chunkId: string;
  distance: number;
}

export function upsertVector(
  db: Database.Database,
  chunkId: string,
  embedding: Float32Array | number[],
): void {
  const emb = embedding instanceof Float32Array ? embedding : new Float32Array(embedding);
  const buf = Buffer.from(emb.buffer, emb.byteOffset, emb.byteLength);
  // vec0 가상 테이블은 UPSERT/REPLACE 미지원 → DELETE + INSERT
  db.prepare(`DELETE FROM chunks_vec WHERE chunk_id = ?`).run(chunkId);
  db.prepare(`INSERT INTO chunks_vec(chunk_id, embedding) VALUES (?, ?)`).run(chunkId, buf);
}

export function deleteVectorsByDoc(db: Database.Database, documentId: string): void {
  db.prepare(
    `DELETE FROM chunks_vec WHERE chunk_id IN (
       SELECT id FROM document_chunks WHERE document_id = ?
     )`,
  ).run(documentId);
}

export function searchVector(
  db: Database.Database,
  queryEmbedding: Float32Array | number[],
  documentId: string,
  topK: number,
): VecSearchHit[] {
  const emb =
    queryEmbedding instanceof Float32Array ? queryEmbedding : new Float32Array(queryEmbedding);
  const buf = Buffer.from(emb.buffer, emb.byteOffset, emb.byteLength);
  const rows = db
    .prepare(
      `SELECT v.chunk_id AS chunkId, v.distance
       FROM chunks_vec v
       JOIN document_chunks c ON c.id = v.chunk_id
       WHERE v.embedding MATCH ? AND k = ? AND c.document_id = ?
       ORDER BY v.distance ASC`,
    )
    .all(buf, topK, documentId) as VecSearchHit[];
  return rows;
}
