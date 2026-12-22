-- Relax. Deployed before the first release that writes only amount_minor: its INSERT names no
-- total. drizzle-kit 0.31 generates a table rebuild here; SQLite 3.53 and newer do it in place.
ALTER TABLE `invoices` ALTER COLUMN `total` DROP NOT NULL;
