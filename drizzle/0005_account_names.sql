ALTER TABLE `sync_rows` ADD `account_name` text;--> statement-breakpoint
ALTER TABLE `sync_rows` ADD `to_account_name` text;--> statement-breakpoint
ALTER TABLE `transactions` ADD `account_name` text;--> statement-breakpoint
ALTER TABLE `transactions` ADD `to_account_name` text;