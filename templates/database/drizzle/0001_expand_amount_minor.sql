-- Expand. The old application still runs and knows only total, so nothing is copied yet:
-- a value copied now is stale after its next write.
ALTER TABLE `invoices` ADD `amount_minor` integer;
