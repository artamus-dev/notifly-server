CREATE TABLE `household_changes` (
	`member_id` text NOT NULL,
	`change_id` text NOT NULL,
	`sync_id` text NOT NULL,
	`outcome` text NOT NULL,
	`revision` integer,
	PRIMARY KEY(`member_id`, `change_id`),
	FOREIGN KEY (`member_id`) REFERENCES `household_members`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `household_invitations` (
	`id` text PRIMARY KEY NOT NULL,
	`token_hash` text NOT NULL,
	`household_id` text,
	`role` text,
	`person_id` text,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`claimed_by_device_id` text,
	`claimed_name` text,
	`verification_code` text,
	FOREIGN KEY (`household_id`) REFERENCES `households`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`person_id`) REFERENCES `household_people`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`claimed_by_device_id`) REFERENCES `devices`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "household_invitations_one_target" CHECK(("household_invitations"."household_id" IS NOT NULL AND "household_invitations"."role" IN ('MEMBER', 'VIEWER') AND "household_invitations"."person_id" IS NULL)
      OR ("household_invitations"."household_id" IS NULL AND "household_invitations"."role" IS NULL AND "household_invitations"."person_id" IS NOT NULL)),
	CONSTRAINT "household_invitations_claim_complete" CHECK(("household_invitations"."claimed_by_device_id" IS NULL) = ("household_invitations"."verification_code" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `household_invitations_token_hash_unique` ON `household_invitations` (`token_hash`);--> statement-breakpoint
CREATE TABLE `household_members` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`person_id` text NOT NULL,
	`name` text NOT NULL,
	`role` text NOT NULL,
	`joined_at` integer NOT NULL,
	`ended_at` integer,
	FOREIGN KEY (`household_id`) REFERENCES `households`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`person_id`) REFERENCES `household_people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "household_members_role_valid" CHECK("household_members"."role" IN ('OWNER', 'MEMBER', 'VIEWER'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `household_members_one_owner` ON `household_members` (`household_id`) WHERE "household_members"."role" = 'OWNER' AND "household_members"."ended_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `household_members_one_active_stay` ON `household_members` (`household_id`,`person_id`) WHERE "household_members"."ended_at" IS NULL;--> statement-breakpoint
CREATE INDEX `household_members_person` ON `household_members` (`person_id`);--> statement-breakpoint
CREATE TABLE `household_people` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `household_person_devices` (
	`device_id` text PRIMARY KEY NOT NULL,
	`person_id` text NOT NULL,
	`linked_at` integer NOT NULL,
	FOREIGN KEY (`device_id`) REFERENCES `devices`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `household_people`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `household_transactions` (
	`household_id` text NOT NULL,
	`sync_id` text NOT NULL,
	`author_member_id` text NOT NULL,
	`revision` integer NOT NULL,
	`title` text,
	`amount_minor` integer,
	`currency` text,
	`type` text,
	`category` text,
	`occurred_at_millis` integer,
	`fee_minor` integer,
	`removed_at` integer,
	`removed_by_member_id` text,
	PRIMARY KEY(`household_id`, `sync_id`),
	FOREIGN KEY (`household_id`) REFERENCES `households`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_member_id`) REFERENCES `household_members`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`removed_by_member_id`) REFERENCES `household_members`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "household_transactions_live_or_tombstone" CHECK(("household_transactions"."removed_at" IS NULL AND "household_transactions"."removed_by_member_id" IS NULL AND "household_transactions"."title" IS NOT NULL
        AND "household_transactions"."amount_minor" IS NOT NULL AND "household_transactions"."currency" IS NOT NULL AND "household_transactions"."type" IS NOT NULL
        AND "household_transactions"."category" IS NOT NULL AND "household_transactions"."occurred_at_millis" IS NOT NULL AND "household_transactions"."fee_minor" IS NOT NULL)
      OR ("household_transactions"."removed_at" IS NOT NULL AND "household_transactions"."removed_by_member_id" IS NOT NULL AND "household_transactions"."title" IS NULL
        AND "household_transactions"."amount_minor" IS NULL AND "household_transactions"."currency" IS NULL AND "household_transactions"."type" IS NULL
        AND "household_transactions"."category" IS NULL AND "household_transactions"."occurred_at_millis" IS NULL AND "household_transactions"."fee_minor" IS NULL)),
	CONSTRAINT "household_transactions_money_valid" CHECK("household_transactions"."amount_minor" >= 1 AND "household_transactions"."amount_minor" <= 9007199254740991 AND "household_transactions"."fee_minor" >= 0 AND "household_transactions"."fee_minor" <= 9007199254740991 - "household_transactions"."amount_minor"),
	CONSTRAINT "household_transactions_type_valid" CHECK("household_transactions"."type" IN ('INCOME', 'EXPENSE', 'TRANSFER') AND ("household_transactions"."type" = 'TRANSFER' OR "household_transactions"."fee_minor" = 0)),
	CONSTRAINT "household_transactions_currency_valid" CHECK("household_transactions"."currency" = 'PHP')
);
--> statement-breakpoint
CREATE INDEX `household_transactions_author` ON `household_transactions` (`author_member_id`);--> statement-breakpoint
CREATE INDEX `household_transactions_remover` ON `household_transactions` (`removed_by_member_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `household_transactions_revision` ON `household_transactions` (`household_id`,`revision`);--> statement-breakpoint
CREATE TABLE `households` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`created_at` integer NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL,
	`transfer_to_member_id` text,
	`owner_changed_at` integer,
	`owner_changed_by` text,
	`dissolves_at` integer
);
--> statement-breakpoint
ALTER TABLE `device_approvals` ADD `access` text DEFAULT 'LEDGER' NOT NULL;