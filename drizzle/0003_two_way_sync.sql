CREATE TABLE `sync_changes` (
	`device_id` text NOT NULL,
	`change_id` integer NOT NULL,
	`sync_id` text NOT NULL,
	`revision` integer NOT NULL,
	PRIMARY KEY(`device_id`, `change_id`),
	FOREIGN KEY (`device_id`) REFERENCES `devices`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sync_id`) REFERENCES `sync_rows`(`sync_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `sync_rows` (
	`sync_id` text PRIMARY KEY NOT NULL,
	`revision` integer NOT NULL,
	`source_id` text NOT NULL,
	`origin_device_id` text,
	`origin_local_id` integer,
	`last_device_id` text,
	`last_change_id` integer,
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
	FOREIGN KEY (`origin_device_id`) REFERENCES `devices`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`last_device_id`) REFERENCES `devices`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "sync_rows_live_or_tombstone" CHECK(("sync_rows"."deleted_at" IS NULL AND "sync_rows"."title" IS NOT NULL AND "sync_rows"."amount_minor" IS NOT NULL
        AND "sync_rows"."currency" IS NOT NULL AND "sync_rows"."type" IS NOT NULL AND "sync_rows"."category" IS NOT NULL
        AND "sync_rows"."occurred_at_millis" IS NOT NULL AND "sync_rows"."fee_minor" IS NOT NULL)
      OR ("sync_rows"."deleted_at" IS NOT NULL AND "sync_rows"."title" IS NULL AND "sync_rows"."amount_minor" IS NULL
        AND "sync_rows"."currency" IS NULL AND "sync_rows"."type" IS NULL AND "sync_rows"."category" IS NULL
        AND "sync_rows"."occurred_at_millis" IS NULL AND "sync_rows"."fee_minor" IS NULL)),
	CONSTRAINT "sync_rows_money_valid" CHECK("sync_rows"."amount_minor" >= 1 AND "sync_rows"."fee_minor" >= 0 AND "sync_rows"."fee_minor" <= 9007199254740991 - "sync_rows"."amount_minor"),
	CONSTRAINT "sync_rows_type_valid" CHECK("sync_rows"."type" IN ('INCOME', 'EXPENSE', 'TRANSFER') AND ("sync_rows"."type" = 'TRANSFER' OR "sync_rows"."fee_minor" = 0))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sync_rows_revision_unique` ON `sync_rows` (`revision`);--> statement-breakpoint
CREATE UNIQUE INDEX `sync_rows_origin` ON `sync_rows` (`origin_device_id`,`origin_local_id`);--> statement-breakpoint
ALTER TABLE `devices` ADD `two_way_since` integer;--> statement-breakpoint
ALTER TABLE `ledger_entries` ADD `deleted_at` integer;