CREATE TABLE IF NOT EXISTS `account_tree_worlds` (
	`user_id` text NOT NULL,
	`tree_id` text NOT NULL,
	`world_name` text NOT NULL,
	PRIMARY KEY(`user_id`, `tree_id`),
	FOREIGN KEY (`user_id`,`tree_id`) REFERENCES `account_trees`(`user_id`,`tree_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `shared_trees` (
	`code` text PRIMARY KEY NOT NULL,
	`content_hash` text NOT NULL,
	`document` text NOT NULL,
	`created_at` integer NOT NULL,
	`opened_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `shared_trees_content_idx` ON `shared_trees` (`content_hash`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `shared_trees_opened_idx` ON `shared_trees` (`opened_at`);