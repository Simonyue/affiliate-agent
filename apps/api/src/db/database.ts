import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { and, asc, desc, eq, gt, sql } from "drizzle-orm";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import {
  CATALOG_SEED,
  EMPTY_COST,
  KolSchema,
  ProductSchema,
  type CampaignPlan,
  type Catalog,
  type CostLedger,
  type ExportArtifact,
  type Kol,
  type Product,
  type TaskEventBody,
  type TaskStatus,
} from "@affiliate/shared";
import * as schema from "./schema";
import { events, kols, meta, products, tasks } from "./schema";

export type TaskRecord = {
  id: string;
  goal: string;
  status: TaskStatus;
  plan: CampaignPlan | null;
  artifact: ExportArtifact | null;
  cost: CostLedger;
  error: string | null;
  createdAt: number;
  updatedAt: number;
};

export type StoredEventRow = TaskEventBody & {
  seq: number;
  taskId: string;
  createdAt: number;
};

const MIGRATION = `
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  goal TEXT NOT NULL,
  status TEXT NOT NULL,
  plan_json TEXT,
  artifact_json TEXT,
  cost_json TEXT NOT NULL,
  error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  task_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (task_id, seq)
);
CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  brand TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  price_cny REAL NOT NULL,
  commission_rate REAL NOT NULL,
  est_conversion REAL NOT NULL,
  tags_json TEXT NOT NULL,
  marketplace TEXT NOT NULL,
  synthetic INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS kols (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  platform TEXT NOT NULL,
  categories_json TEXT NOT NULL,
  tone TEXT NOT NULL,
  audience TEXT NOT NULL,
  focus TEXT NOT NULL,
  opening TEXT NOT NULL,
  follower_band TEXT NOT NULL,
  synthetic INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

function parseJson<T>(value: string | null): T | null {
  if (!value) return null;
  return JSON.parse(value) as T;
}

export class AppDatabase {
  readonly sqlite: Database.Database;
  readonly db: BetterSQLite3Database<typeof schema>;

  constructor(sqlitePath: string) {
    if (sqlitePath !== ":memory:") {
      fs.mkdirSync(path.dirname(sqlitePath), { recursive: true });
    }
    this.sqlite = new Database(sqlitePath);
    this.sqlite.pragma("journal_mode = WAL");
    this.sqlite.exec(MIGRATION);
    this.db = drizzle(this.sqlite, { schema });
  }

  private closed = false;

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.sqlite.close();
  }

  getMeta(key: string): string | undefined {
    return this.db.select().from(meta).where(eq(meta.key, key)).get()?.value;
  }

  setMeta(key: string, value: string): void {
    this.db
      .insert(meta)
      .values({ key, value })
      .onConflictDoUpdate({ target: meta.key, set: { value } })
      .run();
  }

  replaceCatalog(catalog: Catalog): void {
    const write = this.sqlite.transaction(() => {
      this.db.delete(products).run();
      this.db.delete(kols).run();
      if (catalog.products.length) {
        this.db
          .insert(products)
          .values(
            catalog.products.map((product) => ({
              id: product.id,
              brand: product.brand,
              name: product.name,
              category: product.category,
              priceCny: product.priceCny,
              commissionRate: product.commissionRate,
              estConversion: product.estConversion,
              tagsJson: JSON.stringify(product.tags),
              marketplace: product.marketplace,
              synthetic: 1,
            })),
          )
          .run();
      }
      if (catalog.kols.length) {
        this.db
          .insert(kols)
          .values(
            catalog.kols.map((kol) => ({
              id: kol.id,
              name: kol.name,
              platform: kol.platform,
              categoriesJson: JSON.stringify(kol.categories),
              tone: kol.tone,
              audience: kol.audience,
              focus: kol.focus,
              opening: kol.opening,
              followerBand: kol.followerBand,
              synthetic: 1,
            })),
          )
          .run();
      }
      this.setMeta("catalog_seed", String(catalog.seed));
    });
    write();
  }

  ensureCatalog(catalog: Catalog): void {
    const seed = this.getMeta("catalog_seed");
    const count = this.db.select({ value: sql<number>`count(*)` }).from(products).get()?.value ?? 0;
    if (seed !== String(CATALOG_SEED) || count === 0) this.replaceCatalog(catalog);
  }

  listProducts(): Product[] {
    return this.db
      .select()
      .from(products)
      .orderBy(asc(products.id))
      .all()
      .map((row) =>
        ProductSchema.parse({
          id: row.id,
          brand: row.brand,
          name: row.name,
          category: row.category,
          priceCny: row.priceCny,
          commissionRate: row.commissionRate,
          estConversion: row.estConversion,
          tags: JSON.parse(row.tagsJson) as string[],
          marketplace: row.marketplace,
          synthetic: true,
        }),
      );
  }

  listKols(): Kol[] {
    return this.db
      .select()
      .from(kols)
      .orderBy(asc(kols.id))
      .all()
      .map((row) =>
        KolSchema.parse({
          id: row.id,
          name: row.name,
          platform: row.platform,
          categories: JSON.parse(row.categoriesJson),
          tone: row.tone,
          audience: row.audience,
          focus: row.focus,
          opening: row.opening,
          followerBand: row.followerBand,
          synthetic: true,
        }),
      );
  }

  counts(): { products: number; kols: number } {
    const productCount = this.db.select({ value: sql<number>`count(*)` }).from(products).get()?.value ?? 0;
    const kolCount = this.db.select({ value: sql<number>`count(*)` }).from(kols).get()?.value ?? 0;
    return { products: productCount, kols: kolCount };
  }

  insertTask(record: TaskRecord): void {
    this.db
      .insert(tasks)
      .values({
        id: record.id,
        goal: record.goal,
        status: record.status,
        planJson: record.plan ? JSON.stringify(record.plan) : null,
        artifactJson: record.artifact ? JSON.stringify(record.artifact) : null,
        costJson: JSON.stringify(record.cost),
        error: record.error,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
      })
      .run();
  }

  updateTask(id: string, patch: Partial<Omit<TaskRecord, "id" | "createdAt">>): void {
    const current = this.getTask(id);
    if (!current) throw new Error(`任务不存在：${id}`);
    const next: TaskRecord = {
      ...current,
      ...patch,
      updatedAt: Date.now(),
    };
    this.db
      .update(tasks)
      .set({
        goal: next.goal,
        status: next.status,
        planJson: next.plan ? JSON.stringify(next.plan) : null,
        artifactJson: next.artifact ? JSON.stringify(next.artifact) : null,
        costJson: JSON.stringify(next.cost),
        error: next.error,
        updatedAt: next.updatedAt,
      })
      .where(eq(tasks.id, id))
      .run();
  }

  getTask(id: string): TaskRecord | null {
    const row = this.db.select().from(tasks).where(eq(tasks.id, id)).get();
    if (!row) return null;
    return {
      id: row.id,
      goal: row.goal,
      status: row.status as TaskStatus,
      plan: parseJson<CampaignPlan>(row.planJson),
      artifact: parseJson<ExportArtifact>(row.artifactJson),
      cost: parseJson<CostLedger>(row.costJson) ?? EMPTY_COST,
      error: row.error,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  listTasks(limit = 30): TaskRecord[] {
    return this.db
      .select()
      .from(tasks)
      .orderBy(desc(tasks.createdAt))
      .limit(limit)
      .all()
      .map((row) => ({
        id: row.id,
        goal: row.goal,
        status: row.status as TaskStatus,
        plan: parseJson<CampaignPlan>(row.planJson),
        artifact: parseJson<ExportArtifact>(row.artifactJson),
        cost: parseJson<CostLedger>(row.costJson) ?? EMPTY_COST,
        error: row.error,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      }));
  }

  listUnfinished(): TaskRecord[] {
    return this.listTasks(100).filter(
      (task) => task.status !== "completed" && task.status !== "rejected" && task.status !== "failed",
    );
  }

  insertEvent(taskId: string, body: TaskEventBody): StoredEventRow {
    const createdAt = Date.now();
    const write = this.sqlite.transaction(() => {
      const current = this.sqlite
        .prepare("SELECT COALESCE(MAX(seq), 0) AS seq FROM events WHERE task_id = ?")
        .get(taskId) as { seq: number };
      const seq = current.seq + 1;
      this.db
        .insert(events)
        .values({
          taskId,
          seq,
          type: body.type,
          payloadJson: JSON.stringify(body),
          createdAt,
        })
        .run();
      return seq;
    });
    const seq = write();
    return { ...body, seq, taskId, createdAt };
  }

  listEvents(taskId: string, after = 0): StoredEventRow[] {
    return this.db
      .select()
      .from(events)
      .where(and(eq(events.taskId, taskId), gt(events.seq, after)))
      .orderBy(asc(events.seq))
      .all()
      .map((row) => {
        const body = JSON.parse(row.payloadJson) as TaskEventBody;
        return { ...body, seq: row.seq, taskId: row.taskId, createdAt: row.createdAt };
      });
  }
}
