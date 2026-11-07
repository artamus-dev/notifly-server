CREATE TABLE `device_approvals` (
	`device_id` text PRIMARY KEY NOT NULL,
	`approved_at` integer,
	FOREIGN KEY (`device_id`) REFERENCES `devices`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `ledger_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`primary_device_id` text NOT NULL,
	`source_id` text NOT NULL,
	`event_id` text NOT NULL,
	`title` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`currency` text NOT NULL,
	`type` text NOT NULL,
	`category` text NOT NULL,
	`occurred_at_millis` integer NOT NULL,
	`fee_minor` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`primary_device_id`) REFERENCES `devices`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "entries_money_valid" CHECK("ledger_entries"."amount_minor" >= 1 AND "ledger_entries"."amount_minor" <= 9007199254740991 AND "ledger_entries"."fee_minor" >= 0 AND "ledger_entries"."fee_minor" <= 9007199254740991 - "ledger_entries"."amount_minor"),
	CONSTRAINT "entries_type_valid" CHECK("ledger_entries"."type" IN ('INCOME', 'EXPENSE', 'TRANSFER') AND ("ledger_entries"."type" = 'TRANSFER' OR "ledger_entries"."fee_minor" = 0)),
	CONSTRAINT "entries_currency_valid" CHECK("ledger_entries"."currency" = 'PHP')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `entries_source_event` ON `ledger_entries` (`source_id`,`event_id`);--> statement-breakpoint
CREATE TABLE `webhooks` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`token_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	`revoked_at` integer,
	`last_seen_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `webhooks_token_hash_unique` ON `webhooks` (`token_hash`);