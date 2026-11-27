import type { AppConfig } from "../config";
import type { TokenUsage } from "./types";

/**
 * Defaults match published deepseek-chat rates widely mirrored from the
 * LiteLLM model price table (input $0.28, output $0.42, cache read $0.028
 * per 1M tokens, noted as updated Oct 2026). DeepSeek's own pricing page
 * changes model ids and peak/off-peak rates; override the env vars rather
 * than treating these defaults as a quote.
 */
export function costUsd(usage: TokenUsage, config: Pick<AppConfig, "priceInputPerM" | "priceOutputPerM" | "priceCacheReadPerM">): number {
  const cacheRead = Math.min(usage.cacheReadTokens, usage.inputTokens);
  const billableInput = Math.max(0, usage.inputTokens - cacheRead);
  const usd =
    (billableInput / 1_000_000) * config.priceInputPerM +
    (cacheRead / 1_000_000) * config.priceCacheReadPerM +
    (usage.outputTokens / 1_000_000) * config.priceOutputPerM;
  return Math.round(usd * 1_000_000) / 1_000_000;
}
