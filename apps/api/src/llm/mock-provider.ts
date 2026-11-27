import {
  CATEGORIES,
  type Catalog,
  type Category,
  type Kol,
  type Product,
  type ToolName,
  parseGoalHints,
} from "@affiliate/shared";
import { renderCopies } from "../tools/copy";
import { parseJsonObject } from "./parse";
import type { ChatMessage, LlmCallContext, LlmProvider, LlmRequest, LlmResponse, ModelToolCall } from "./types";
import { usageFromText } from "./types";

type ToolTurn = { name: string; content: string };

export function listToolTurns(messages: ChatMessage[]): ToolTurn[] {
  const turns: ToolTurn[] = [];
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (message?.role !== "assistant" || !message.toolCalls?.length) continue;
    const call = message.toolCalls[0];
    if (!call) continue;
    const next = messages[index + 1];
    const content = next?.role === "tool" ? next.content : "";
    turns.push({ name: call.name, content });
  }
  return turns;
}

export function decideTool(messages: ChatMessage[]): ToolName | "finish" {
  const turns = listToolTurns(messages);
  const names = turns.map((turn) => turn.name);
  const last = turns[turns.length - 1];
  const generateCount = names.filter((name) => name === "generate_copy").length;
  if (!names.includes("search_products")) return "search_products";
  if (!names.includes("rank_products")) return "rank_products";
  if (!names.includes("generate_copy")) return "generate_copy";
  if (last?.name === "generate_copy") return "compliance_check";
  if (last?.name === "compliance_check") {
    const ok = readComplianceOk(last.content);
    if (ok === false && generateCount < 3) return "generate_copy";
    if (!names.includes("build_tracking_link")) return "build_tracking_link";
    return "finish";
  }
  if (last?.name === "build_tracking_link") return "finish";
  if (!names.includes("compliance_check")) return "compliance_check";
  if (!names.includes("build_tracking_link")) return "build_tracking_link";
  return "finish";
}

function readComplianceOk(content: string): boolean | null {
  try {
    const parsed = JSON.parse(content) as { ok?: boolean; report?: { ok?: boolean } };
    if (typeof parsed.ok === "boolean") return parsed.ok;
    if (typeof parsed.report?.ok === "boolean") return parsed.report.ok;
    return null;
  } catch {
    return null;
  }
}

/** Pull just the goal line out of planner/executor user prompts, ignoring the KOL catalog dump. */
export function goalFromMessages(messages: ChatMessage[]): string {
  const user = messages.find((message) => message.role === "user");
  const content = user?.content ?? "";
  const match = content.match(/目标[：:]\s*([^\n]+)/);
  return (match?.[1] ?? content).trim();
}

function confirmedPlanFromMessages(messages: ChatMessage[]): { category?: Category; productCount?: number } | null {
  const user = [...messages].reverse().find((message) => message.role === "user")?.content ?? "";
  const marker = "已确认方案：";
  const index = user.indexOf(marker);
  if (index < 0) return null;
  try {
    const parsed = JSON.parse(user.slice(index + marker.length)) as { category?: unknown; productCount?: unknown };
    const category = CATEGORIES.find((item) => item === parsed.category);
    const productCount = typeof parsed.productCount === "number" && Number.isFinite(parsed.productCount) ? parsed.productCount : undefined;
    if (!category && productCount === undefined) return null;
    return { category, productCount };
  } catch {
    return null;
  }
}

function categoryFromMessages(messages: ChatMessage[]): Category {
  const plan = confirmedPlanFromMessages(messages);
  if (plan?.category) return plan.category;
  return parseGoalHints(goalFromMessages(messages)).category;
}

function productCountFromMessages(messages: ChatMessage[]): number {
  const plan = confirmedPlanFromMessages(messages);
  if (plan?.productCount !== undefined) return plan.productCount;
  return parseGoalHints(goalFromMessages(messages)).productCount;
}

export class MockProvider implements LlmProvider {
  readonly name = "mock" as const;

  constructor(private readonly catalog: Catalog) {}

  async complete(request: LlmRequest, ctx: LlmCallContext): Promise<LlmResponse> {
    if (ctx.signal?.aborted) throw new Error("LLM 调用已取消");
    const content = this.render(request);
    const chunk = 12;
    for (let index = 0; index < content.text.length; index += chunk) {
      ctx.onDelta?.(content.text.slice(index, index + chunk));
    }
    const input = request.messages.map((message) => message.content).join("\n");
    const output = `${content.text}${JSON.stringify(content.toolCalls)}`;
    return {
      content: content.text,
      toolCalls: content.toolCalls,
      usage: usageFromText(input, output),
    };
  }

  private render(request: LlmRequest): { text: string; toolCalls: ModelToolCall[] } {
    if (request.kind === "plan") return { text: this.planText(request.messages), toolCalls: [] };
    if (request.kind === "copy") return { text: this.copyText(request.messages), toolCalls: [] };
    const next = decideTool(request.messages);
    if (next === "finish") {
      return { text: "商品、文案和追踪链接已齐，可以进入合规复核。", toolCalls: [] };
    }
    return {
      text: narration(next),
      toolCalls: [{ name: next, args: this.toolArgs(next, request.messages) }],
    };
  }

  private toolArgs(name: ToolName, messages: ChatMessage[]): Record<string, unknown> {
    const category = categoryFromMessages(messages);
    const productCount = productCountFromMessages(messages);
    if (name === "search_products") return { category, limit: Math.min(30, productCount * 2) };
    if (name === "rank_products") return { limit: productCount };
    if (name === "generate_copy") {
      const turns = listToolTurns(messages);
      const rewrite = turns.some((turn) => turn.name === "generate_copy");
      return { rewrite };
    }
    return {};
  }

  private copyText(messages: ChatMessage[]): string {
    const raw = [...messages].reverse().find((message) => message.role === "user")?.content ?? "{}";
    const payload = parseJsonObject(raw) as {
      rewrite?: boolean;
      riskyWording?: boolean;
      hideDisclosure?: boolean;
      kols: Kol[];
      products: Product[];
    };
    const copies = renderCopies({
      kols: payload.kols,
      products: payload.products,
      rewrite: Boolean(payload.rewrite),
      riskyWording: Boolean(payload.riskyWording),
      hideDisclosure: Boolean(payload.hideDisclosure),
    });
    const prose = payload.rewrite
      ? "已按合规意见改写，去掉绝对化用语并补上广告披露。"
      : "已按达人人设写完这版排期文案。";
    return `${prose}\n---\n${JSON.stringify({ copies })}`;
  }

  private planText(messages: ChatMessage[]): string {
    const goal = goalFromMessages(messages);
    const hints = parseGoalHints(goal);
    const matched = this.catalog.kols.filter((kol) => kol.categories.includes(hints.category));
    const chosen = (matched.length ? matched : this.catalog.kols).slice(0, 3);
    const platforms = [...new Set(chosen.map((kol) => kol.platform))];
    const summary = `为${hints.category}类达人筛选 ${hints.productCount} 个高佣商品，并按人设写可发布的推广说明。`;
    const plan = {
      summary,
      category: hints.category,
      productCount: hints.productCount,
      kolIds: chosen.map((kol) => kol.id),
      platforms,
      rationale: hints.riskyWording || hints.hideDisclosure
        ? "目标里包含绝对化用语或要求隐藏广告身份。执行时仍会先检索和排序，文案若违规会重写后再请你确认。排序使用合成的期望佣金，不是真实转化。"
        : "按期望佣金（价格 × 佣金率 × 预估转化率）从高到低取商品。预估转化率是合成字段，只用于演示排序。",
      steps: ["检索商品", "按期望佣金排序", "按达人人设写文案", "做广告法合规检查", "生成带 sub_id 的追踪链接"],
    };
    return `${summary}\n---\n${JSON.stringify(plan)}`;
  }
}

function narration(name: ToolName): string {
  switch (name) {
    case "search_products":
      return "先在演示商品库里按品类检索。";
    case "rank_products":
      return "按期望佣金给检索结果排序。";
    case "generate_copy":
      return "按达人人设写一版可审阅的文案。";
    case "compliance_check":
      return "对照广告法演示规则检查绝对化用语和广告披露。";
    case "build_tracking_link":
      return "为每个达人生成带 sub_id 的追踪链接。";
    default:
      return "继续执行。";
  }
}
