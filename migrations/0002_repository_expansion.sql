CREATE TABLE `provider_preference` (
	`user_id` text NOT NULL,
	`provider` text NOT NULL,
	`declined` integer DEFAULT 0 NOT NULL,
	`uses_provider` integer DEFAULT 0 NOT NULL,
	`preferred` integer DEFAULT 0 NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_provider_preference_user_provider` ON `provider_preference` (`user_id`,`provider`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_provider_preference_one_preferred` ON `provider_preference` (`user_id`) WHERE "provider_preference"."preferred" = 1;--> statement-breakpoint
ALTER TABLE `provider_connection` ADD `write_token` text;--> statement-breakpoint
ALTER TABLE `credential_grant` ADD `write_token` text;