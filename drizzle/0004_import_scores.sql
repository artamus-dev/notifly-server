CREATE TABLE `import_scores` (
	`id` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`kind` text NOT NULL,
	`format` text NOT NULL,
	`model` text NOT NULL,
	`correct` integer NOT NULL,
	`corrected` integer NOT NULL,
	`missed` integer NOT NULL,
	`invented` integer NOT NULL,
	`fixed_date` integer NOT NULL,
	`fixed_title` integer NOT NULL,
	`fixed_amount` integer NOT NULL,
	`fixed_fee` integer NOT NULL,
	`fixed_type` integer NOT NULL,
	`fixed_category` integer NOT NULL,
	`created_at` integer NOT NULL
);
