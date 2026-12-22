-- Backfill. Deployed when every running version writes both columns, and never later than
-- the release that stops writing total: from then on amount_minor is the newer value.
-- IS NOT also corrects a row that has both values and was changed by the old application.
-- SUBJECT: every accepted currency has two decimal places. Small table: one statement in the
-- migration. A large table is backfilled in batches by a job instead.
UPDATE `invoices` SET `amount_minor` = CAST(round(`total` * 100) AS INTEGER)
WHERE `amount_minor` IS NOT CAST(round(`total` * 100) AS INTEGER);
