import type { AppConfig } from "../config";
import { costUsd } from "./pricing";
import { CostCapError, LlmHttpError, type LlmCallContext, type LlmProvider, type LlmRequest, type LlmResponse } from "./types";

export type GatewayResult = LlmResponse & { costUsd: number };

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryable(error: unknown): boolean {
  if (error instanceof LlmHttpError) return error.retryable;
  if (error instanceof CostCapError) return false;
  if (error instanceof Error) {
    return error.name === "TimeoutError" || error.name === "TypeError" || /fetch|network|ECONN/i.test(error.message);
  }
  return false;
}

export class LlmGateway {
  constructor(
    private readonly provider: LlmProvider,
    private readonly config: AppConfig,
  ) {}

  get providerName(): string {
    return this.provider.name;
  }

  async complete(request: LlmRequest, ctx: { costSoFarUsd: number; onDelta?: (text: string) => void; signal?: AbortSignal }): Promise<GatewayResult> {
    if (ctx.costSoFarUsd >= this.config.costCapUsd) {
      throw new CostCapError(`已达到单任务成本上限 $${this.config.costCapUsd.toFixed(2)}，停止继续调用模型。`);
    }
    let attempt = 0;
    let lastError: unknown;
    while (attempt <= this.config.maxRetries) {
      try {
        if (this.provider.name === "mock" && this.config.mockStepDelayMs > 0) {
          await delay(this.config.mockStepDelayMs);
        }
        const callCtx: LlmCallContext = {
          timeoutMs: this.config.timeoutMs,
          onDelta: ctx.onDelta,
          signal: ctx.signal,
        };
        const response = await this.provider.complete(request, callCtx);
        return { ...response, costUsd: costUsd(response.usage, this.config) };
      } catch (error) {
        lastError = error;
        if (!retryable(error) || attempt === this.config.maxRetries) throw error;
        await delay(300 * 2 ** attempt);
        attempt += 1;
      }
    }
    throw lastError;
  }
}
