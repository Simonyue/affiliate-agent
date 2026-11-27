import { afterEach, describe, expect, it } from "vitest";
import type { Catalog } from "@affiliate/shared";
import { generateCatalog } from "@affiliate/shared";
import type { LlmProvider, LlmRequest, LlmResponse } from "../src/llm/types";
import { MockProvider } from "../src/llm/mock-provider";
import { runGoal, tempContext } from "./helpers";

let cleanup: (() => Promise<void>) | null = null;

afterEach(async () => {
  if (cleanup) await cleanup();
  cleanup = null;
});

describe("agent graph", () => {
  it("approves a plan, runs tools, and exports tracking links", async () => {
    const opened = await tempContext();
    cleanup = opened.cleanup;
    const task = await runGoal(opened.ctx, "下周给美妆类 KOL 推 10 个高佣商品");
    expect(task.status).toBe("completed");
    expect(task.artifact?.products).toHaveLength(10);
    expect(task.artifact?.copies.length).toBeGreaterThan(0);
    expect(task.artifact?.links.length).toBe(task.artifact!.products.length * task.artifact!.copies.length);
    expect(task.artifact?.links.every((link) => link.url.includes(`sub_id=${link.kolId}`) && link.url.includes("utm_medium=affiliate"))).toBe(true);
    expect(task.artifact?.compliance.final.ok).toBe(true);
    const names = opened.ctx.events.list(task.id).flatMap((event) => (event.type === "tool_call" ? [event.name] : []));
    expect(names).toEqual([
      "search_products",
      "rank_products",
      "generate_copy",
      "compliance_check",
      "build_tracking_link",
    ]);
    expect(task.cost.llmCalls).toBeGreaterThan(0);
    expect(task.cost.usd).toBeGreaterThan(0);
    const events = opened.ctx.events.list(task.id);
    expect(events.map((event) => event.seq)).toEqual(events.map((_, index) => index + 1));
    expect(events.some((event) => event.type === "token")).toBe(true);
    expect(events.some((event) => event.type === "approval_required" && event.stage === "plan")).toBe(true);
    expect(events.some((event) => event.type === "approval_required" && event.stage === "publish")).toBe(true);
    expect(events.at(-1)?.type).toBe("done");
  });

  it("intercepts a risky first draft before export", async () => {
    const opened = await tempContext();
    cleanup = opened.cleanup;
    const task = await runGoal(opened.ctx, "给护肤类达人推 6 个商品，文案请写成全网最佳");
    expect(task.status).toBe("completed");
    const history = task.artifact?.compliance.history ?? [];
    expect(history.some((report) => !report.ok)).toBe(true);
    expect(task.artifact?.compliance.final.ok).toBe(true);
    const blob = task.artifact?.copies.map((copy) => `${copy.title}\n${copy.body}`).join("\n") ?? "";
    expect(blob).not.toContain("最佳");
    expect(blob).toContain("广告");
  });

  it("stops when the operator rejects the plan", async () => {
    const opened = await tempContext();
    cleanup = opened.cleanup;
    const task = await runGoal(opened.ctx, "家居类 4 个", (current) => {
      if (current.status === "awaiting_plan_approval") return { stage: "plan", action: "reject", comment: "这个品类先不做" };
      return "stop";
    });
    expect(task.status).toBe("rejected");
    expect(task.artifact).toBeNull();
    expect(opened.ctx.events.list(task.id).some((event) => event.type === "tool_call")).toBe(false);
  });

  it("applies a plan edit before execution", async () => {
    const opened = await tempContext();
    cleanup = opened.cleanup;
    const task = await runGoal(opened.ctx, "数码类 8 个桌面配件", (current) => {
      if (current.status === "awaiting_plan_approval" && current.plan) {
        return { stage: "plan", action: "edit", plan: { ...current.plan, productCount: 4, summary: "只保留 4 个桌面配件" } };
      }
      if (current.status === "awaiting_publish_approval") return { stage: "publish", action: "approve" };
      return "stop";
    });
    expect(task.status).toBe("completed");
    expect(task.plan?.productCount).toBe(4);
    expect(task.artifact?.products).toHaveLength(4);
  });

  it("stops a tool loop and a zero cost cap", async () => {
    const catalog = generateCatalog();
    const looping = await tempContext({}, (loaded) => loopingProvider(loaded));
    cleanup = looping.cleanup;
    const looped = await runGoal(looping.ctx, "美妆类 4 个");
    expect(looped.status).toBe("failed");
    expect(looped.error).toMatch(/重复工具调用/);
    await looping.cleanup();
    cleanup = null;

    const capped = await tempContext({ costCapUsd: 0 });
    cleanup = capped.cleanup;
    const stopped = await runGoal(capped.ctx, "食品类 4 个");
    expect(stopped.status).toBe("failed");
    expect(stopped.error).toMatch(/成本上限/);
    expect(catalog.products.length).toBeGreaterThan(0);
  });

  it("replays events after a cursor", async () => {
    const opened = await tempContext();
    cleanup = opened.cleanup;
    const id = opened.ctx.runner.start("运动类 4 个");
    await opened.ctx.runner.waitUntilSettled(id);
    const all = opened.ctx.events.list(id);
    const cursor = all[1]?.seq ?? 1;
    const rest = opened.ctx.events.list(id, cursor);
    expect(rest[0]?.seq).toBe(cursor + 1);
    expect(rest).toHaveLength(all.length - cursor);
  });
});

function loopingProvider(catalog: Catalog): LlmProvider {
  const mock = new MockProvider(catalog);
  return {
    name: "mock",
    async complete(request: LlmRequest, ctx) {
      if (request.kind === "plan") return mock.complete(request, ctx);
      const response: LlmResponse = {
        content: "继续检索。",
        toolCalls: [{ name: "search_products", args: { category: "美妆", limit: 4, keyword: "" } }],
        usage: { inputTokens: 20, outputTokens: 8, cacheReadTokens: 0 },
      };
      return response;
    },
  };
}
