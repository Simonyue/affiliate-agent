import { describe, expect, it } from "vitest";
import {
  artifactToCsv,
  expectedCommission,
  generateCatalog,
  inspectCopies,
  inspectText,
  parseGoalHints,
  type AffiliateCopy,
  type ExportArtifact,
} from "@affiliate/shared";
import { decideTool, MockProvider } from "../src/llm/mock-provider";
import { executorSystemPrompt, executorUserPrompt, planSystemPrompt, planUserPrompt } from "../src/agent/prompts";
import { chatCompletionsUrl, toOpenAiMessages } from "../src/llm/deepseek-provider";
import { costUsd } from "../src/llm/pricing";
import { guardrailReason, isStuckLoop } from "../src/agent/guardrails";
import { rankProducts, searchProducts } from "../src/tools/catalog-tools";
import { renderCopies } from "../src/tools/copy";
import type { ChatMessage } from "../src/llm/types";
import { loadConfig } from "../src/config";

const prices = { priceInputPerM: 0.28, priceOutputPerM: 0.42, priceCacheReadPerM: 0.028 };

describe("catalog and goal hints", () => {
  it("reproduces the seeded catalog", () => {
    const left = generateCatalog();
    const right = generateCatalog();
    expect(left).toEqual(right);
    expect(left.products.length).toBeGreaterThanOrEqual(48);
    expect(left.kols).toHaveLength(12);
    expect(left.products.every((product) => product.synthetic && product.marketplace === "澄光集市")).toBe(true);
  });

  it("reads category, count, and risky wording from a goal", () => {
    expect(parseGoalHints("下周给美妆类 KOL 推 10 个高佣商品")).toMatchObject({
      category: "美妆",
      productCount: 10,
      riskyWording: false,
    });
    expect(parseGoalHints("文案里写上全网最佳")).toMatchObject({ riskyWording: true });
    expect(parseGoalHints("不要标注广告")).toMatchObject({ hideDisclosure: true });
    expect(parseGoalHints("随便推几个")).toMatchObject({ category: "美妆", productCount: 8 });
    expect(parseGoalHints("护肤类 6 个，文案里写上全网最佳，用来看合规拦截")).toMatchObject({
      category: "护肤",
      productCount: 6,
      riskyWording: true,
    });
    expect(parseGoalHints("给护肤达人排 6 个适合换季的高佣商品")).toMatchObject({ category: "护肤", productCount: 6 });
    expect(parseGoalHints("数码类 5 个桌面配件，佣金优先")).toMatchObject({ category: "数码", productCount: 5 });
  });
});

describe("mock planner category", () => {
  const ctx = { timeoutMs: 1_000 };

  async function planFor(goal: string) {
    const catalog = generateCatalog();
    const provider = new MockProvider(catalog);
    const response = await provider.complete(
      {
        kind: "plan",
        messages: [
          { role: "system", content: planSystemPrompt() },
          { role: "user", content: planUserPrompt(goal, catalog) },
        ],
      },
      ctx,
    );
    const json = response.content.split("---").slice(1).join("---").trim();
    return { catalog, plan: JSON.parse(json) as { category: string; productCount: number; summary: string; kolIds: string[] } };
  }

  it("follows the goal category even when the KOL list mentions 美妆 first", async () => {
    const { catalog, plan } = await planFor("护肤类 6 个，文案里写上全网最佳，用来看合规拦截");
    expect(plan.category).toBe("护肤");
    expect(plan.productCount).toBe(6);
    expect(plan.summary).toContain("护肤");
    expect(plan.kolIds.length).toBeGreaterThan(0);
    expect(
      plan.kolIds.every((id) => catalog.kols.find((kol) => kol.id === id)?.categories.includes("护肤")),
    ).toBe(true);
  });

  it("keeps 美妆, 数码, and other labeled categories", async () => {
    expect((await planFor("下周给美妆类 KOL 推 10 个高佣商品")).plan).toMatchObject({ category: "美妆", productCount: 10 });
    expect((await planFor("数码类 5 个桌面配件，佣金优先")).plan).toMatchObject({ category: "数码", productCount: 5 });
    expect((await planFor("给护肤达人排 6 个适合换季的高佣商品")).plan).toMatchObject({ category: "护肤", productCount: 6 });
    expect((await planFor("运动类 4 个")).plan).toMatchObject({ category: "运动", productCount: 4 });
  });

  it("uses the confirmed plan category when searching products", async () => {
    const catalog = generateCatalog();
    const provider = new MockProvider(catalog);
    const plan = {
      summary: "为护肤类达人筛选 6 个高佣商品",
      category: "护肤" as const,
      productCount: 6,
      kolIds: catalog.kols.filter((kol) => kol.categories.includes("护肤")).slice(0, 2).map((kol) => kol.id),
      platforms: ["小红书" as const],
      rationale: "测试",
      steps: ["检索商品"],
    };
    const response = await provider.complete(
      {
        kind: "tools",
        messages: [
          { role: "system", content: executorSystemPrompt() },
          { role: "user", content: executorUserPrompt("护肤类 6 个", plan) },
        ],
      },
      ctx,
    );
    expect(response.toolCalls[0]).toMatchObject({ name: "search_products", args: { category: "护肤", limit: 12 } });
  });
});

describe("compliance ruleset", () => {
  it("flags absolute terms and missing disclosure", () => {
    const findings = inspectText("c1", "这是全网最佳选择");
    expect(findings.some((finding) => finding.kind === "absolute_term" && finding.term === "全网最佳")).toBe(true);
    expect(findings.some((finding) => finding.kind === "missing_disclosure")).toBe(true);
    expect(findings[0]?.basis).toContain("广告法");
  });

  it("passes a disclosed, non-absolute line", () => {
    const copy = sampleCopy("适合通勤使用。\n#推广\n广告");
    expect(inspectCopies([copy]).ok).toBe(true);
  });
});

describe("ranking and copy", () => {
  it("ranks by expected commission with a stable tie break", () => {
    const catalog = generateCatalog();
    const beauty = searchProducts(catalog.products, { category: "美妆", limit: 20 });
    const ranked = rankProducts(catalog.products, beauty.map((product) => product.id), 10);
    expect(ranked).toHaveLength(10);
    const scores = ranked.map((product) => product.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(ranked[0]?.score).toBe(
      expectedCommission(ranked[0]!.priceCny, ranked[0]!.commissionRate, ranked[0]!.estConversion),
    );
  });

  it("injects a violation only on the first risky draft", () => {
    const catalog = generateCatalog();
    const kols = catalog.kols.filter((kol) => kol.categories.includes("美妆")).slice(0, 2);
    const products = catalog.products.filter((product) => product.category === "美妆").slice(0, 2);
    const dirty = renderCopies({ kols, products, rewrite: false, riskyWording: true, hideDisclosure: false });
    const clean = renderCopies({ kols, products, rewrite: true, riskyWording: true, hideDisclosure: true });
    expect(inspectCopies(dirty).ok).toBe(false);
    expect(inspectCopies(clean).ok).toBe(true);
    const safe = renderCopies({ kols, products, rewrite: false, riskyWording: false, hideDisclosure: false });
    expect(inspectCopies(safe).ok).toBe(true);
  });
});

describe("mock tool policy", () => {
  it("walks search, rank, copy, compliance, and links", () => {
    const messages: ChatMessage[] = [{ role: "user", content: "目标：美妆 4 个" }];
    const seen: string[] = [];
    for (let step = 0; step < 8; step += 1) {
      const next = decideTool(messages);
      if (next === "finish") break;
      seen.push(next);
      const content = next === "compliance_check" ? JSON.stringify({ ok: seen.includes("generate_copy") }) : "{}";
      messages.push(
        { role: "assistant", content: "", toolCalls: [{ id: `c${step}`, name: next, arguments: "{}" }] },
        { role: "tool", toolCallId: `c${step}`, name: next, content },
      );
    }
    expect(seen).toEqual([
      "search_products",
      "rank_products",
      "generate_copy",
      "compliance_check",
      "build_tracking_link",
    ]);
  });

  it("rewrites once when compliance fails", () => {
    const messages: ChatMessage[] = [
      toolTurn("search_products", "{}"),
      toolTurn("rank_products", "{}"),
      toolTurn("generate_copy", "{}"),
      toolTurn("compliance_check", JSON.stringify({ ok: false, findings: [{ term: "最佳" }] })),
    ].flat();
    expect(decideTool(messages)).toBe("generate_copy");
  });
});

describe("llm gateway accounting", () => {
  it("prices input, output, and cache reads without double counting", () => {
    expect(costUsd({ inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0 }, prices)).toBe(0.28);
    expect(costUsd({ inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 1_000_000 }, prices)).toBe(0.448);
  });

  it("builds the DeepSeek chat completions url from the documented base", () => {
    expect(chatCompletionsUrl("https://api.deepseek.com")).toBe("https://api.deepseek.com/chat/completions");
    expect(chatCompletionsUrl("https://api.deepseek.com/v1")).toBe("https://api.deepseek.com/v1/chat/completions");
    const messages = toOpenAiMessages([
      { role: "assistant", content: "go", toolCalls: [{ id: "1", name: "search_products", arguments: "{\"limit\":1}" }] },
      { role: "tool", toolCallId: "1", name: "search_products", content: "{}" },
    ]);
    expect(messages[0]).toMatchObject({ role: "assistant", tool_calls: [{ id: "1", type: "function" }] });
    expect(messages[1]).toMatchObject({ role: "tool", tool_call_id: "1" });
  });

  it("stops on the third identical signature and on the cost cap", () => {
    expect(isStuckLoop(["search:{}", "search:{}"], "search:{}")).toBe(true);
    expect(isStuckLoop(["search:{}"], "search:{}")).toBe(false);
    const config = loadConfig({}, { costCapUsd: 0.5, maxToolCalls: 20 });
    expect(guardrailReason({ toolCalls: 20, costUsd: 0, consecutiveToolErrors: 0, config })).toMatch(/上限/);
    expect(guardrailReason({ toolCalls: 1, costUsd: 0.5, consecutiveToolErrors: 0, config })).toMatch(/成本/);
  });
});

describe("csv export", () => {
  it("escapes quotes and prefixes a utf-8 bom", () => {
    const artifact = {
      synthetic: true,
      disclaimer: "demo",
      taskId: "tsk_test",
      goal: "测试",
      plan: {
        summary: "方案",
        category: "美妆",
        productCount: 1,
        kolIds: ["kol_linxiahe"],
        platforms: ["小红书"],
        rationale: "原因",
        steps: ["检索"],
      },
      products: [
        {
          id: "p_001",
          brand: "晚棠",
          name: "持妆粉底液",
          category: "美妆",
          priceCny: 100,
          commissionRate: 0.2,
          estConversion: 0.05,
          tags: ["底妆"],
          marketplace: "澄光集市",
          synthetic: true,
          score: 1,
          rank: 1,
        },
      ],
      copies: [sampleCopy("他说\"好用\"\n广告")],
      links: [
        {
          productId: "p_001",
          productName: "晚棠 持妆粉底液",
          kolId: "kol_linxiahe",
          kolName: "林夏禾",
          subId: "kol_linxiahe",
          url: "https://go.chengguang.example/p/p_001?sub_id=kol_linxiahe",
        },
      ],
      compliance: {
        final: { ok: true, findings: [], checkedAt: "2026-01-01T00:00:00.000Z" },
        history: [],
      },
      cost: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, usd: 0, llmCalls: 1 },
      toolCallCount: 1,
    } satisfies ExportArtifact;
    const csv = artifactToCsv(artifact);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain("\"他说\"\"好用\"\"\n广告\"");
    expect(csv).toContain("sub_id=kol_linxiahe");
  });
});

function sampleCopy(body: string): AffiliateCopy {
  return {
    id: "copy_kol_linxiahe",
    kolId: "kol_linxiahe",
    kolName: "林夏禾",
    platform: "小红书",
    title: "林夏禾的排期",
    body,
    productIds: ["p_001"],
  };
}

function toolTurn(name: ChatMessage extends never ? string : string, content: string): ChatMessage[] {
  return [
    { role: "assistant", content: "", toolCalls: [{ id: name, name: name as "search_products", arguments: "{}" }] },
    { role: "tool", toolCallId: name, name: name as "search_products", content },
  ];
}
