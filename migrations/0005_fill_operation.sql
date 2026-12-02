CREATE TABLE `credential_fill_operation` (
	`operation_id` text PRIMARY KEY NOT NULL,
	`entry_id` text NOT NULL,
	`user_id` text NOT NULL,
	`conversation_id` text NOT NULL,
	`agent_id` text NOT NULL,
	`browser_id` text NOT NULL,
	`receiver_epoch` text NOT NULL,
	`grant_revision` integer NOT NULL,
	`intent_digest` text NOT NULL,
	`prepared` text NOT NULL,
	`state` text NOT NULL,
	`receipt` text,
	`created_at` text NOT NULL,
	`finished_at` text,
	FOREIGN KEY (`entry_id`) REFERENCES `credential_grant`(`entry_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `credential_fill_active_browser` ON `credential_fill_operation` (`user_id`,`browser_id`) WHERE "credential_fill_operation"."state" = 'intent';--> statement-breakpoint
CREATE UNIQUE INDEX `credential_fill_active_entry` ON `credential_fill_operation` (`entry_id`) WHERE "credential_fill_operation"."state" = 'intent';