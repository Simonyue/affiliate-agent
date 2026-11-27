import { integer, real, sqliteTable, text, primaryKey } from "drizzle-orm/sqlite-core";

export const tasks = sqliteTable("tasks", {
  id: text("id").primaryKey(),
  goal: text("goal").notNull(),
  status: text("status").notNull(),
  planJson: text("plan_json"),
  artifactJson: text("artifact_json"),
  costJson: text("cost_json").notNull(),
  error: text("error"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const events = sqliteTable(
  "events",
  {
    taskId: text("task_id").notNull(),
    seq: integer("seq").notNull(),
    type: text("type").notNull(),
    payloadJson: text("payload_json").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.taskId, table.seq] })],
);

export const products = sqliteTable("products", {
  id: text("id").primaryKey(),
  brand: text("brand").notNull(),
  name: text("name").notNull(),
  category: text("category").notNull(),
  priceCny: real("price_cny").notNull(),
  commissionRate: real("commission_rate").notNull(),
  estConversion: real("est_conversion").notNull(),
  tagsJson: text("tags_json").notNull(),
  marketplace: text("marketplace").notNull(),
  synthetic: integer("synthetic").notNull(),
});

export const kols = sqliteTable("kols", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  platform: text("platform").notNull(),
  categoriesJson: text("categories_json").notNull(),
  tone: text("tone").notNull(),
  audience: text("audience").notNull(),
  focus: text("focus").notNull(),
  opening: text("opening").notNull(),
  followerBand: text("follower_band").notNull(),
  synthetic: integer("synthetic").notNull(),
});

export const meta = sqliteTable("meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});
