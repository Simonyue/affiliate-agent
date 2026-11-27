import type { AppConfig } from "../config";

export function guardrailReason(input: {
  toolCalls: number;
  costUsd: number;
  consecutiveToolErrors: number;
  config: AppConfig;
}): string | null {
  if (input.toolCalls >= input.config.maxToolCalls) {
    return `工具调用已达上限 ${input.config.maxToolCalls} 次，已停止。`;
  }
  if (input.costUsd >= input.config.costCapUsd) {
    return `已达到单任务成本上限 $${input.config.costCapUsd.toFixed(2)}，已停止。`;
  }
  if (input.consecutiveToolErrors >= 3) {
    return "工具连续失败 3 次，已停止。";
  }
  return null;
}

/** Block the third identical call in a row. Two repeats can be a correction; three is a loop. */
export function isStuckLoop(signatures: string[], next: string): boolean {
  const tail = signatures.slice(-2);
  return tail.length === 2 && tail.every((item) => item === next);
}

export function stableSignature(name: string, args: unknown): string {
  return `${name}:${JSON.stringify(sortValue(args))}`;
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map((key) => [key, sortValue((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}
