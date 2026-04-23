CREATE TABLE `document_chunks` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`chunk_index` integer NOT NULL,
	`section_path` text NOT NULL,
	`md_offset_start` integer NOT NULL,
	`md_offset_end` integer NOT NULL,
	`page_start` integer NOT NULL,
	`page_end` integer NOT NULL,
	`text` text NOT NULL,
	`token_count` integer NOT NULL,
	`block_ids_json` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `document_chunks_doc_idx` ON `document_chunks` (`document_id`,`chunk_index`);--> statement-breakpoint
CREATE INDEX `document_chunks_doc_page` ON `document_chunks` (`document_id`,`page_start`);--> statement-breakpoint
CREATE TABLE `embed_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`last_error` text,
	`started_at` integer,
	`finished_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "embed_jobs_status_check" CHECK("embed_jobs"."status" IN ('queued','processing','succeeded','failed','canceled'))
);
--> statement-breakpoint
CREATE INDEX `embed_jobs_status_idx` ON `embed_jobs` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `embed_jobs_doc_idx` ON `embed_jobs` (`document_id`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_parse_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`last_error` text,
	`started_at` integer,
	`finished_at` integer,
	`created_at` integer NOT NULL,
	`backend` text,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "parse_jobs_status_check" CHECK("__new_parse_jobs"."status" IN ('queued','processing','succeeded','failed','canceled')),
	CONSTRAINT "parse_jobs_backend_check" CHECK("__new_parse_jobs"."backend" IS NULL OR "__new_parse_jobs"."backend" IN ('marker','docling'))
);
--> statement-breakpoint
INSERT INTO `__new_parse_jobs`("id", "document_id", "status", "attempts", "last_error", "started_at", "finished_at", "created_at", "backend") SELECT "id", "document_id", "status", "attempts", "last_error", "started_at", "finished_at", "created_at", NULL FROM `parse_jobs`;--> statement-breakpoint
DROP TABLE `parse_jobs`;--> statement-breakpoint
ALTER TABLE `__new_parse_jobs` RENAME TO `parse_jobs`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `parse_jobs_status_created_at_idx` ON `parse_jobs` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `parse_jobs_document_id_idx` ON `parse_jobs` (`document_id`);--> statement-breakpoint
CREATE TABLE `__new_document_blocks` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`page` integer NOT NULL,
	`block_type` text NOT NULL,
	`bbox_json` text NOT NULL,
	`md_offset_start` integer NOT NULL,
	`md_offset_end` integer NOT NULL,
	`heading_level` integer,
	`text_preview` text,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "document_blocks_block_type_check" CHECK("__new_document_blocks"."block_type" IN ('text','heading','table','figure','equation','list','code','caption','other'))
);
--> statement-breakpoint
INSERT INTO `__new_document_blocks`("id", "document_id", "page", "block_type", "bbox_json", "md_offset_start", "md_offset_end", "heading_level", "text_preview") SELECT "id", "document_id", "page", "block_type", "bbox_json", "md_offset_start", "md_offset_end", "heading_level", "text_preview" FROM `document_blocks`;--> statement-breakpoint
DROP TABLE `document_blocks`;--> statement-breakpoint
ALTER TABLE `__new_document_blocks` RENAME TO `document_blocks`;--> statement-breakpoint
CREATE INDEX `document_blocks_document_page_idx` ON `document_blocks` (`document_id`,`page`);--> statement-breakpoint
CREATE INDEX `document_blocks_document_type_idx` ON `document_blocks` (`document_id`,`block_type`);--> statement-breakpoint
CREATE INDEX `document_blocks_document_offset_idx` ON `document_blocks` (`document_id`,`md_offset_start`);--> statement-breakpoint
CREATE TABLE `__new_documents` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`original_filename` text NOT NULL,
	`byte_size` integer NOT NULL,
	`sha256` text NOT NULL,
	`stored_path` text NOT NULL,
	`status` text DEFAULT 'uploaded' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "documents_status_check" CHECK("__new_documents"."status" IN ('uploaded','parsing','parsed','failed'))
);
--> statement-breakpoint
INSERT INTO `__new_documents`("id", "user_id", "original_filename", "byte_size", "sha256", "stored_path", "status", "created_at") SELECT "id", "user_id", "original_filename", "byte_size", "sha256", "stored_path", "status", "created_at" FROM `documents`;--> statement-breakpoint
DROP TABLE `documents`;--> statement-breakpoint
ALTER TABLE `__new_documents` RENAME TO `documents`;--> statement-breakpoint
CREATE INDEX `documents_user_id_created_at_idx` ON `documents` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `documents_sha256_idx` ON `documents` (`sha256`);