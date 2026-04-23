CREATE TABLE `document_blocks` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`page` integer NOT NULL,
	`block_type` text NOT NULL CHECK (`block_type` IN ('text','heading','table','figure','equation','list','code','caption','other')),
	`bbox_json` text NOT NULL,
	`md_offset_start` integer NOT NULL,
	`md_offset_end` integer NOT NULL,
	`heading_level` integer,
	`text_preview` text,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `document_blocks_document_page_idx` ON `document_blocks` (`document_id`,`page`);--> statement-breakpoint
CREATE INDEX `document_blocks_document_type_idx` ON `document_blocks` (`document_id`,`block_type`);--> statement-breakpoint
CREATE INDEX `document_blocks_document_offset_idx` ON `document_blocks` (`document_id`,`md_offset_start`);--> statement-breakpoint
CREATE TABLE `parse_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL CHECK (`status` IN ('queued','processing','succeeded','failed','canceled')),
	`attempts` integer DEFAULT 0 NOT NULL,
	`last_error` text,
	`started_at` integer,
	`finished_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `parse_jobs_status_created_at_idx` ON `parse_jobs` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `parse_jobs_document_id_idx` ON `parse_jobs` (`document_id`);--> statement-breakpoint
CREATE TABLE `user_selections` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`user_id` text NOT NULL,
	`page` integer NOT NULL,
	`bbox_json` text NOT NULL,
	`selected_text` text NOT NULL,
	`block_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`block_id`) REFERENCES `document_blocks`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `user_selections_document_user_created_at_idx` ON `user_selections` (`document_id`,`user_id`,`created_at`);