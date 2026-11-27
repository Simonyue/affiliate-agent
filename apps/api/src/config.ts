import path from "node:path";
import { fileURLToPath } from "node:url";

export type LlmProviderName = "mock" | "deepseek";

export type AppConfig = {
  provider: LlmProviderName;
  deepseekApiKey: string;
  deepseekBaseUrl: string;
  deepseekModel: string;
  sqlitePath: string;
  checkpointPath: string;
  checkpointUrl: string;
  port: number;
  webOrigin: string;
  costCapUsd: number;
  timeoutMs: number;
  maxRetries: number;
  maxToolCalls: number;
  maxComplianceRewrites: number;
  maxPublishEdits: number;
  mockStepDelayMs: number;
  priceInputPerM: number;
  priceOutputPerM: number;
  priceCacheReadPerM: number;
};

export type ConfigOverrides = Partial<AppConfig>;

function num(value: string | undefined, fallback: number): number {
  if (value == null || value.trim() === "") return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env, overrides: ConfigOverrides = {}): AppConfig {
  const provider = (overrides.provider ?? env.LLM_PROVIDER ?? "mock").toLowerCase();
  if (provider !== "mock" && provider !== "deepseek") {
    throw new Error(`LLM_PROVIDER must be mock or deepseek, received ${provider}`);
  }
  const base: AppConfig = {
    provider,
    deepseekApiKey: env.DEEPSEEK_API_KEY?.trim() ?? "",
    deepseekBaseUrl: env.DEEPSEEK_BASE_URL?.trim() || "https://api.deepseek.com",
    deepseekModel: env.DEEPSEEK_MODEL?.trim() || "deepseek-chat",
    sqlitePath: resolveDataPath(env.SQLITE_PATH, "data/app.sqlite"),
    checkpointPath: resolveDataPath(env.CHECKPOINT_PATH, "data/checkpoints.sqlite"),
    checkpointUrl: env.CHECKPOINT_URL?.trim() || "",
    port: num(env.PORT, 8787),
    webOrigin: env.WEB_ORIGIN?.trim() || "http://127.0.0.1:4731",
    costCapUsd: num(env.TASK_COST_CAP_USD, 0.5),
    timeoutMs: num(env.LLM_TIMEOUT_MS, 60_000),
    maxRetries: num(env.LLM_MAX_RETRIES, 2),
    maxToolCalls: num(env.MAX_TOOL_CALLS, 20),
    maxComplianceRewrites: num(env.MAX_COMPLIANCE_REWRITES, 2),
    maxPublishEdits: 5,
    mockStepDelayMs: num(env.MOCK_STEP_DELAY_MS, 0),
    priceInputPerM: num(env.LLM_PRICE_INPUT_PER_M, 0.28),
    priceOutputPerM: num(env.LLM_PRICE_OUTPUT_PER_M, 0.42),
    priceCacheReadPerM: num(env.LLM_PRICE_CACHE_READ_PER_M, 0.028),
  };
  return { ...base, ...overrides, provider: overrides.provider ?? base.provider };
}

function resolveDataPath(value: string | undefined, fallback: string): string {
  const raw = value?.trim() || fallback;
  if (path.isAbsolute(raw)) return raw;
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, "../../..", raw);
}
