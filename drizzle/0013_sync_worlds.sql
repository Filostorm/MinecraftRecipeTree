CREATE TABLE IF NOT EXISTS `account_worlds` (
	`user_id` text NOT NULL,
	`world_id` text NOT NULL,
	`added_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `world_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`world_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `account_worlds_world_idx` ON `account_worlds` (`world_id`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `sync_code_attempts` (
	`id` text PRIMARY KEY NOT NULL,
	`client_hash` text NOT NULL,
	`kind` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `sync_code_attempts_client_idx` ON `sync_code_attempts` (`client_hash`,`kind`,`created_at`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `sync_worlds` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`minecraft_version` text NOT NULL,
	`pack_name` text NOT NULL,
	`world_name` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `sync_worlds_code_idx` ON `sync_worlds` (`code`);