import { sqliteTable, text, integer, index, check } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';

/*
 * documents.status 전이 규칙:
 *   uploaded → parsing   (worker가 잡 클레임 시)
 *   parsing  → parsed    (성공)
 *   parsing  → failed    (최대 재시도 초과)
 *   failed   → queued    (수동 재파싱 요청 → 이어서 parsing)
 *   parsed   → parsing   (수동 재파싱 요청)
 *
 * M2 embed 상태는 documents.status 확장 없이 embed_jobs.status로 관찰.
 * "완전 준비" = documents.status === 'parsed' AND embed_jobs.latest.status === 'succeeded'
 */

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  displayName: text('display_name'),
  createdAt: integer('created_at').notNull().default(sql`(unixepoch() * 1000)`),
});

export const inviteCodes = sqliteTable(
  'invite_codes',
  {
    code: text('code').primaryKey(),
    email: text('email').notNull(),
    createdBy: text('created_by').references(() => users.id),
    createdAt: integer('created_at').notNull().default(sql`(unixepoch() * 1000)`),
    redeemedAt: integer('redeemed_at'),
    redeemedBy: text('redeemed_by').references(() => users.id),
  },
  (t) => ({
    emailIdx: index('invite_codes_email_idx').on(t.email),
    redeemedAtIdx: index('invite_codes_redeemed_at_idx').on(t.redeemedAt),
  }),
);

export const magicLinkTokens = sqliteTable(
  'magic_link_tokens',
  {
    tokenHash: text('token_hash').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at').notNull().default(sql`(unixepoch() * 1000)`),
    expiresAt: integer('expires_at').notNull(),
    usedAt: integer('used_at'),
  },
  (t) => ({
    userIdIdx: index('magic_link_tokens_user_id_idx').on(t.userId),
    expiresAtIdx: index('magic_link_tokens_expires_at_idx').on(t.expiresAt),
  }),
);

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at').notNull().default(sql`(unixepoch() * 1000)`),
    expiresAt: integer('expires_at').notNull(),
    userAgent: text('user_agent'),
    ip: text('ip'),
  },
  (t) => ({
    userIdIdx: index('sessions_user_id_idx').on(t.userId),
    expiresAtIdx: index('sessions_expires_at_idx').on(t.expiresAt),
  }),
);

export const documents = sqliteTable(
  'documents',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    originalFilename: text('original_filename').notNull(),
    byteSize: integer('byte_size').notNull(),
    sha256: text('sha256').notNull(),
    storedPath: text('stored_path').notNull(),
    status: text('status', { enum: ['uploaded', 'parsing', 'parsed', 'failed'] })
      .notNull()
      .default('uploaded'),
    createdAt: integer('created_at').notNull().default(sql`(unixepoch() * 1000)`),
  },
  (t) => ({
    statusCheck: check('documents_status_check', sql`${t.status} IN ('uploaded','parsing','parsed','failed')`),
    userIdCreatedAtIdx: index('documents_user_id_created_at_idx').on(t.userId, t.createdAt),
    sha256Idx: index('documents_sha256_idx').on(t.sha256),
  }),
);

export const parseJobs = sqliteTable(
  'parse_jobs',
  {
    id: text('id').primaryKey(),
    documentId: text('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    status: text('status', {
      enum: ['queued', 'processing', 'succeeded', 'failed', 'canceled'],
    })
      .notNull()
      .default('queued'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    startedAt: integer('started_at'),
    finishedAt: integer('finished_at'),
    createdAt: integer('created_at').notNull(),
    backend: text('backend'),
  },
  (t) => ({
    statusCheck: check('parse_jobs_status_check', sql`${t.status} IN ('queued','processing','succeeded','failed','canceled')`),
    backendCheck: check('parse_jobs_backend_check', sql`${t.backend} IS NULL OR ${t.backend} IN ('marker','docling')`),
    statusCreatedAtIdx: index('parse_jobs_status_created_at_idx').on(t.status, t.createdAt),
    documentIdIdx: index('parse_jobs_document_id_idx').on(t.documentId),
  }),
);

export const documentBlocks = sqliteTable(
  'document_blocks',
  {
    id: text('id').primaryKey(),
    documentId: text('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    page: integer('page').notNull(),
    blockType: text('block_type', {
      enum: ['text', 'heading', 'table', 'figure', 'equation', 'list', 'code', 'caption', 'other'],
    }).notNull(),
    bboxJson: text('bbox_json').notNull(),
    mdOffsetStart: integer('md_offset_start').notNull(),
    mdOffsetEnd: integer('md_offset_end').notNull(),
    headingLevel: integer('heading_level'),
    textPreview: text('text_preview'),
  },
  (t) => ({
    blockTypeCheck: check('document_blocks_block_type_check', sql`${t.blockType} IN ('text','heading','table','figure','equation','list','code','caption','other')`),
    documentPageIdx: index('document_blocks_document_page_idx').on(t.documentId, t.page),
    documentTypeIdx: index('document_blocks_document_type_idx').on(t.documentId, t.blockType),
    documentOffsetIdx: index('document_blocks_document_offset_idx').on(t.documentId, t.mdOffsetStart),
  }),
);

export const userSelections = sqliteTable(
  'user_selections',
  {
    id: text('id').primaryKey(),
    documentId: text('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    page: integer('page').notNull(),
    bboxJson: text('bbox_json').notNull(),
    selectedText: text('selected_text').notNull(),
    blockId: text('block_id').references(() => documentBlocks.id, { onDelete: 'set null' }),
    createdAt: integer('created_at').notNull(),
  },
  (t) => ({
    documentUserCreatedAtIdx: index('user_selections_document_user_created_at_idx').on(
      t.documentId,
      t.userId,
      t.createdAt,
    ),
  }),
);

export const documentChunks = sqliteTable(
  'document_chunks',
  {
    id: text('id').primaryKey(),
    documentId: text('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    chunkIndex: integer('chunk_index').notNull(),
    sectionPath: text('section_path').notNull(),
    mdOffsetStart: integer('md_offset_start').notNull(),
    mdOffsetEnd: integer('md_offset_end').notNull(),
    pageStart: integer('page_start').notNull(),
    pageEnd: integer('page_end').notNull(),
    text: text('text').notNull(),
    tokenCount: integer('token_count').notNull(),
    blockIdsJson: text('block_ids_json').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => ({
    byDocIdx: index('document_chunks_doc_idx').on(t.documentId, t.chunkIndex),
    byDocPage: index('document_chunks_doc_page').on(t.documentId, t.pageStart),
  }),
);

export const embedJobs = sqliteTable(
  'embed_jobs',
  {
    id: text('id').primaryKey(),
    documentId: text('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    status: text('status', {
      enum: ['queued', 'processing', 'succeeded', 'failed', 'canceled'],
    })
      .notNull()
      .default('queued'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    startedAt: integer('started_at'),
    finishedAt: integer('finished_at'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => ({
    statusCheck: check('embed_jobs_status_check', sql`${t.status} IN ('queued','processing','succeeded','failed','canceled')`),
    byStatus: index('embed_jobs_status_idx').on(t.status, t.createdAt),
    byDoc: index('embed_jobs_doc_idx').on(t.documentId),
  }),
);
