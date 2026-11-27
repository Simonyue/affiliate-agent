import type { ToolName } from "@affiliate/shared";
import type { AppConfig } from "../config";
import { LlmHttpError, type ChatMessage, type LlmCallContext, type LlmProvider, type LlmRequest, type LlmResponse, type ModelToolCall, type TokenUsage, type ToolDefinition } from "./types";

type FetchLike = typeof fetch;

type DeepSeekChunk = {
  choices?: {
    delta?: {
      content?: string | null;
      tool_calls?: {
        index?: number;
        id?: string;
        function?: { name?: string; arguments?: string };
      }[];
    };
    message?: {
      content?: string | null;
      tool_calls?: {
        id?: string;
        function?: { name?: string; arguments?: string };
      }[];
    };
  }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_cache_hit_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
  };
};

export function chatCompletionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/$/, "");
  if (trimmed.endsWith("/chat/completions")) return trimmed;
  return `${trimmed}/chat/completions`;
}

export function toOpenAiMessages(messages: ChatMessage[]): Record<string, unknown>[] {
  return messages.map((message) => {
    if (message.role === "assistant" && message.toolCalls?.length) {
      return {
        role: "assistant",
        content: message.content || null,
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: "function",
          function: { name: call.name, arguments: call.arguments },
        })),
      };
    }
    if (message.role === "tool") {
      return { role: "tool", tool_call_id: message.toolCallId, content: message.content };
    }
    return { role: message.role, content: message.content };
  });
}

export function toOpenAiTools(tools: ToolDefinition[]): Record<string, unknown>[] {
  return tools.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));
}

function readUsage(usage: DeepSeekChunk["usage"]): TokenUsage {
  const inputTokens = usage?.prompt_tokens ?? 0;
  const outputTokens = usage?.completion_tokens ?? 0;
  const cacheReadTokens = usage?.prompt_cache_hit_tokens ?? usage?.prompt_tokens_details?.cached_tokens ?? 0;
  return { inputTokens, outputTokens, cacheReadTokens };
}

function parseToolArgs(raw: string | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export class DeepSeekProvider implements LlmProvider {
  readonly name = "deepseek" as const;

  constructor(
    private readonly config: Pick<AppConfig, "deepseekApiKey" | "deepseekBaseUrl" | "deepseekModel">,
    private readonly fetchImpl: FetchLike = fetch,
  ) {}

  async complete(request: LlmRequest, ctx: LlmCallContext): Promise<LlmResponse> {
    if (!this.config.deepseekApiKey) {
      throw new LlmHttpError("未配置 DEEPSEEK_API_KEY", 401, false);
    }
    const stream = request.kind !== "tools";
    const body: Record<string, unknown> = {
      model: this.config.deepseekModel,
      messages: toOpenAiMessages(request.messages),
      temperature: request.temperature ?? (request.kind === "tools" ? 0 : 0.3),
      stream,
    };
    if (request.tools?.length) {
      body.tools = toOpenAiTools(request.tools);
      body.tool_choice = "auto";
    }
    const timeout = AbortSignal.timeout(ctx.timeoutMs);
    const signal = ctx.signal ? AbortSignal.any([ctx.signal, timeout]) : timeout;
    const response = await this.fetchImpl(chatCompletionsUrl(this.config.deepseekBaseUrl), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.config.deepseekApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ...body, stream }),
      signal,
    });
    if (!response.ok) {
      const detail = await response.text();
      const retryable = [408, 409, 429, 500, 502, 503, 504].includes(response.status);
      throw new LlmHttpError(`DeepSeek 请求失败（${response.status}）：${detail.slice(0, 300)}`, response.status, retryable);
    }
    if (!stream) return this.readJson(response);
    return this.readStream(response, ctx.onDelta);
  }

  private async readJson(response: Response): Promise<LlmResponse> {
    const payload = (await response.json()) as DeepSeekChunk;
    const message = payload.choices?.[0]?.message;
    const toolCalls = mapToolCalls(message?.tool_calls);
    return {
      content: message?.content ?? "",
      toolCalls,
      usage: readUsage(payload.usage),
    };
  }

  private async readStream(response: Response, onDelta?: (text: string) => void): Promise<LlmResponse> {
    if (!response.body) throw new LlmHttpError("DeepSeek 没有返回响应体", 502, true);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let content = "";
    const toolBuffers = new Map<number, { name: string; args: string }>();
    let usage: TokenUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const data = trimmed.slice(5).trim();
        if (!data || data === "[DONE]") continue;
        const chunk = JSON.parse(data) as DeepSeekChunk;
        if (chunk.usage) usage = readUsage(chunk.usage);
        const delta = chunk.choices?.[0]?.delta;
        if (delta?.content) {
          content += delta.content;
          onDelta?.(delta.content);
        }
        for (const call of delta?.tool_calls ?? []) {
          const index = call.index ?? 0;
          const current = toolBuffers.get(index) ?? { name: "", args: "" };
          if (call.function?.name) current.name = call.function.name;
          if (call.function?.arguments) current.args += call.function.arguments;
          toolBuffers.set(index, current);
        }
      }
    }
    const toolCalls: ModelToolCall[] = [...toolBuffers.values()]
      .filter((call) => call.name)
      .map((call) => ({ name: call.name as ToolName, args: parseToolArgs(call.args) }));
    return { content, toolCalls, usage };
  }
}

function mapToolCalls(
  calls: { function?: { name?: string; arguments?: string } }[] | undefined,
): ModelToolCall[] {
  return (calls ?? [])
    .filter((call) => call.function?.name)
    .map((call) => ({
      name: call.function?.name as ToolName,
      args: parseToolArgs(call.function?.arguments),
    }));
}
