-- sqlite-vec 벡터 테이블 (BGE-M3 1024-dim)
-- sqlite-vec 확장이 로드된 상태에서만 적용 가능
CREATE VIRTUAL TABLE IF NOT EXISTS chunks_vec USING vec0(
  chunk_id TEXT PRIMARY KEY,
  embedding FLOAT[1024]
);
--> statement-breakpoint
-- FTS5 형태소 인덱스 (kiwipiepy 토큰화 결과를 공백 join하여 저장)
-- chunk_id UNINDEXED: 저장되지만 FTS 인덱스에 포함 안 됨 (JOIN용)
-- 재임베딩 시 deleteFtsByDoc → 재삽입
CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
  chunk_id UNINDEXED,
  tokens
);
