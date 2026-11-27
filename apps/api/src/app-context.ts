import fs from "node:fs";
import path from "node:path";
import { CATALOG_SEED, generateCatalog, type Catalog } from "@affiliate/shared";
import { compileAgentGraph, type AgentGraph } from "./agent/graph";
import { AgentRunner } from "./agent/runner";
import { bindRuntime, type Runtime } from "./agent/runtime";
import { loadConfig, type AppConfig, type ConfigOverrides } from "./config";
import { AppDatabase } from "./db/database";
import { EventLog } from "./events/event-log";
import { DeepSeekProvider } from "./llm/deepseek-provider";
import { LlmGateway } from "./llm/gateway";
import { MockProvider } from "./llm/mock-provider";
import type { LlmProvider } from "./llm/types";
import { Toolbox } from "./tools/toolbox";

export type AppContext = {
  config: AppConfig;
  catalog: Catalog;
  db: AppDatabase;
  events: EventLog;
  runner: AgentRunner;
  graph: AgentGraph;
  toolbox: Toolbox;
  close: () => Promise<void>;
};

export async function createAppContext(
  overrides: ConfigOverrides = {},
  providerFactory?: (catalog: Catalog) => LlmProvider,
): Promise<AppContext> {
  const config = loadConfig(process.env, overrides);
  if (config.sqlitePath !== ":memory:") fs.mkdirSync(path.dirname(config.sqlitePath), { recursive: true });
  if (!config.checkpointUrl && config.checkpointPath !== ":memory:") {
    fs.mkdirSync(path.dirname(config.checkpointPath), { recursive: true });
  }
  const seeded = generateCatalog(CATALOG_SEED);
  const db = new AppDatabase(config.sqlitePath);
  db.ensureCatalog(seeded);
  const catalog: Catalog = {
    seed: seeded.seed,
    disclaimer: seeded.disclaimer,
    products: db.listProducts(),
    kols: db.listKols(),
  };
  const events = new EventLog(db);
  const resolved = providerFactory ? providerFactory(catalog) : createProvider(config, catalog);
  if (config.provider === "deepseek" && !providerFactory && !config.deepseekApiKey) {
    throw new Error("LLM_PROVIDER=deepseek 需要 DEEPSEEK_API_KEY。本地演示请使用 LLM_PROVIDER=mock。");
  }
  const llm = new LlmGateway(resolved, config);
  const toolbox = new Toolbox(catalog, llm);
  const runtime: Runtime = { llm, toolbox, events, config };
  const checkpoint = await openCheckpointer(config);
  const graph = compileAgentGraph(checkpoint.saver);
  const runner = new AgentRunner(graph, db, events, runtime);
  bindRuntime("__app__", runtime);
  return {
    config,
    catalog,
    db,
    events,
    runner,
    graph,
    toolbox,
    close: async () => {
      await checkpoint.close();
      db.close();
    },
  };
}

function createProvider(config: AppConfig, catalog: Catalog): LlmProvider {
  if (config.provider === "deepseek") return new DeepSeekProvider(config);
  return new MockProvider(catalog);
}

async function openCheckpointer(config: AppConfig): Promise<{ saver: object; close: () => Promise<void> }> {
  if (config.checkpointUrl) {
    const mod = await import("@langchain/langgraph-checkpoint-postgres");
    const saver = mod.PostgresSaver.fromConnString(config.checkpointUrl);
    await saver.setup();
    return {
      saver,
      close: async () => {
        const closer = saver as { end?: () => Promise<void> };
        if (closer.end) await closer.end();
      },
    };
  }
  const mod = await import("@langchain/langgraph-checkpoint-sqlite");
  const created = mod.SqliteSaver.fromConnString(config.checkpointPath);
  const saver = created instanceof Promise ? await created : created;
  return {
    saver,
    close: async () => {
      const db = (saver as { db?: { close?: () => void } }).db;
      db?.close?.();
    },
  };
}
