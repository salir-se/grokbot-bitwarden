CREATE TABLE `receiver_session` (
	`connection_id` text PRIMARY KEY NOT NULL,
	`receiver_epoch` text NOT NULL,
	`enrollment_ref` text NOT NULL,
	`authority_id` text NOT NULL,
	`authority_generation` integer NOT NULL,
	`artifact_sha256` text NOT NULL,
	`receiver_fingerprint` text NOT NULL,
	`peer_fingerprint` text NOT NULL,
	`relay_session` text NOT NULL,
	`checkpoint_seq` integer NOT NULL,
	`checkpoint_digest` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`connection_id`) REFERENCES `provider_connection`(`connection_id`) ON UPDATE no action ON DELETE cascade
);
