CREATE TABLE `accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT "accounts_email_normalized" CHECK("accounts"."email" = lower(trim("accounts"."email")) AND "accounts"."email" LIKE '%_@_%')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_email_unique` ON `accounts` (`email`);--> statement-breakpoint
CREATE TABLE `invoice_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`invoice_id` text NOT NULL,
	`position` integer NOT NULL,
	`description` text NOT NULL,
	`quantity` integer NOT NULL,
	`unit_price_minor` integer NOT NULL,
	FOREIGN KEY (`invoice_id`) REFERENCES `invoices`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "invoice_lines_position_positive" CHECK(typeof("invoice_lines"."position") = 'integer' AND "invoice_lines"."position" >= 1),
	CONSTRAINT "invoice_lines_description_length" CHECK(length("invoice_lines"."description") BETWEEN 1 AND 500),
	CONSTRAINT "invoice_lines_quantity_positive" CHECK(typeof("invoice_lines"."quantity") = 'integer' AND "invoice_lines"."quantity" >= 1),
	CONSTRAINT "invoice_lines_unit_price_nonnegative" CHECK(typeof("invoice_lines"."unit_price_minor") = 'integer' AND "invoice_lines"."unit_price_minor" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invoice_lines_invoice_position_unique` ON `invoice_lines` (`invoice_id`,`position`);--> statement-breakpoint
CREATE TABLE `invoices` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`number` text NOT NULL,
	`status` text NOT NULL,
	`total` real NOT NULL,
	`currency` text NOT NULL,
	`due_on` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "invoices_status_known" CHECK("invoices"."status" IN ('draft', 'issued', 'paid', 'void')),
	CONSTRAINT "invoices_currency_code" CHECK("invoices"."currency" GLOB '[A-Z][A-Z][A-Z]'),
	CONSTRAINT "invoices_due_on_date" CHECK(date("invoices"."due_on") IS "invoices"."due_on"),
	CONSTRAINT "invoices_version_positive" CHECK(typeof("invoices"."version") = 'integer' AND "invoices"."version" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invoices_account_number_unique` ON `invoices` (`account_id`,`number`);--> statement-breakpoint
CREATE INDEX `invoices_account_created_idx` ON `invoices` (`account_id`,`created_at`,`id`);