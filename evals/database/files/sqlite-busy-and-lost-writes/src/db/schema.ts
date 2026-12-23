import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const orders = sqliteTable("orders", {
  id: text().primaryKey(),
  customerId: text("customer_id").notNull(),
  total: integer().notNull(),
});

export const orderItems = sqliteTable("order_items", {
  id: text().primaryKey(),
  orderId: text("order_id")
    .notNull()
    .references(() => orders.id),
  sku: text().notNull(),
  quantity: integer().notNull(),
});

export const stock = sqliteTable("stock", {
  sku: text().primaryKey(),
  quantity: integer().notNull(),
});
