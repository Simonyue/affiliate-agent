import type { ToolName } from "@affiliate/shared";

export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | {
      role: "assistant";
      content: string;
      toolCalls?: { id: string; name: string; arguments: string }[];
    }
  | { role: "tool"; toolCallId: string; name: string; content: string };

export type ToolDefinition = {
  name: ToolName;
  description: string;
  parameters: Record<string, unknown>;
};

export type TokenUsage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
};

export type LlmKind = "plan" | "tools" | "copy";

export type LlmRequest = {
  kind: LlmKind;
  messages: ChatMessage[];
  tools?: ToolDefinition[];
  temperature?: number;
};

export type ModelToolCall = {
  name: ToolName;
  args: Record<string, unknown>;
};

export type LlmResponse = {
  content: string;
  toolCalls: ModelToolCall[];
  usage: TokenUsage;
};

export type LlmCallContext = {
  timeoutMs: number;
  onDelta?: (text: string) => void;
  signal?: AbortSignal;
};

export interface LlmProvider {
  readonly name: "mock" | "deepseek";
  complete(request: LlmRequest, ctx: LlmCallContext): Promise<LlmResponse>;
}

export class LlmHttpError extends Error {
  readonly status: number;
  readonly retryable: boolean;

  constructor(message: string, status: number, retryable: boolean) {
    super(message);
    this.name = "LlmHttpError";
    this.status = status;
    this.retryable = retryable;
  }
}

export class CostCapError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CostCapError";
  }
}

export function estimateTokens(text: string): number {
  let tokens = 0;
  for (const char of text) {
    tokens += /[\u4e00-\u9fff]/.test(char) ? 1 : 0.25;
  }
  return Math.max(1, Math.ceil(tokens));
}

export function usageFromText(input: string, output: string): TokenUsage {
  return {
    inputTokens: estimateTokens(input),
    outputTokens: estimateTokens(output),
    cacheReadTokens: 0,
  };
}
