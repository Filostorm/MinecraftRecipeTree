CREATE TABLE IF NOT EXISTS `account_device_links` (
	`device_code_hash` text PRIMARY KEY NOT NULL,
	`user_code` text NOT NULL,
	`device_name` text NOT NULL,
	`client_hash` text NOT NULL,
	`user_id` text,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `account_device_links_user_code_idx` ON `account_device_links` (`user_code`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `account_device_links_rate_limit_idx` ON `account_device_links` (`client_hash`,`created_at`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `account_devices` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`name` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_used_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `account_devices_token_hash_idx` ON `account_devices` (`token_hash`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `account_devices_user_idx` ON `account_devices` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `account_records` (
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`record_key` text NOT NULL,
	`revision` integer NOT NULL,
	`deleted` integer DEFAULT 0 NOT NULL,
	`value` text,
	`source` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `kind`, `record_key`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `account_records_user_revision_idx` ON `account_records` (`user_id`,`revision`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `account_sync_state` (
	`user_id` text PRIMARY KEY NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `account_trees` (
	`user_id` text NOT NULL,
	`tree_id` text NOT NULL,
	`revision` integer NOT NULL,
	`deleted` integer DEFAULT 0 NOT NULL,
	`minecraft_version` text NOT NULL,
	`pack_name` text,
	`root_key` text NOT NULL,
	`source` text NOT NULL,
	`document` text,
	`byte_length` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `tree_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `account_trees_user_revision_idx` ON `account_trees` (`user_id`,`revision`);