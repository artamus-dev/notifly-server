CREATE TABLE `devices` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`manufacturer` text,
	`model` text,
	`os_version` text,
	`app_version` text NOT NULL,
	`token_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_seen_at` integer,
	`revoked_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `devices_token_hash_unique` ON `devices` (`token_hash`);--> statement-breakpoint
CREATE TABLE `pairing_codes` (
	`code_hash` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `server_meta` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `transactions` (
	`device_id` text NOT NULL,
	`local_id` integer NOT NULL,
	`last_change_id` integer NOT NULL,
	`title` text,
	`amount_minor` integer,
	`currency` text,
	`type` text,
	`category` text,
	`occurred_at_millis` integer,
	`fee_minor` integer,
	`deleted_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`device_id`, `local_id`),
	FOREIGN KEY (`device_id`) REFERENCES `devices`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "transactions_live_or_tombstone" CHECK(("transactions"."deleted_at" IS NULL AND "transactions"."title" IS NOT NULL AND "transactions"."amount_minor" IS NOT NULL
        AND "transactions"."currency" IS NOT NULL AND "transactions"."type" IS NOT NULL AND "transactions"."category" IS NOT NULL
        AND "transactions"."occurred_at_millis" IS NOT NULL AND "transactions"."fee_minor" IS NOT NULL)
      OR ("transactions"."deleted_at" IS NOT NULL AND "transactions"."title" IS NULL AND "transactions"."amount_minor" IS NULL
        AND "transactions"."currency" IS NULL AND "transactions"."type" IS NULL AND "transactions"."category" IS NULL
        AND "transactions"."occurred_at_millis" IS NULL AND "transactions"."fee_minor" IS NULL)),
	CONSTRAINT "transactions_amount_positive" CHECK("transactions"."amount_minor" > 0),
	CONSTRAINT "transactions_fee_non_negative" CHECK("transactions"."fee_minor" >= 0),
	CONSTRAINT "transactions_type_valid" CHECK("transactions"."type" IN ('INCOME', 'EXPENSE', 'TRANSFER')),
	CONSTRAINT "transactions_fee_only_on_transfers" CHECK("transactions"."type" = 'TRANSFER' OR "transactions"."fee_minor" = 0)
);
