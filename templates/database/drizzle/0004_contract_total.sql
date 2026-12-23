PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_invoices` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`number` text NOT NULL,
	`status` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`currency` text NOT NULL,
	`due_on` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "invoices_status_known" CHECK("__new_invoices"."status" IN ('draft', 'issued', 'paid', 'void')),
	CONSTRAINT "invoices_currency_code" CHECK("__new_invoices"."currency" GLOB '[A-Z][A-Z][A-Z]'),
	CONSTRAINT "invoices_due_on_date" CHECK(date("__new_invoices"."due_on") IS "__new_invoices"."due_on"),
	CONSTRAINT "invoices_version_positive" CHECK(typeof("__new_invoices"."version") = 'integer' AND "__new_invoices"."version" >= 1),
	CONSTRAINT "invoices_amount_nonnegative" CHECK(typeof("__new_invoices"."amount_minor") = 'integer' AND "__new_invoices"."amount_minor" >= 0)
);
--> statement-breakpoint
INSERT INTO `__new_invoices`("id", "account_id", "number", "status", "amount_minor", "currency", "due_on", "version", "created_at", "updated_at") SELECT "id", "account_id", "number", "status", "amount_minor", "currency", "due_on", "version", "created_at", "updated_at" FROM `invoices`;--> statement-breakpoint
-- destructive: drops the column total. amount_minor holds every value since the backfill in
-- 0002, and no running version reads or writes total since the release that shipped 0003.
DROP TABLE `invoices`;--> statement-breakpoint
ALTER TABLE `__new_invoices` RENAME TO `invoices`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `invoices_account_number_unique` ON `invoices` (`account_id`,`number`);--> statement-breakpoint
CREATE INDEX `invoices_account_created_idx` ON `invoices` (`account_id`,`created_at`,`id`);