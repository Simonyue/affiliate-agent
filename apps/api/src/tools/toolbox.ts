import {
  CampaignPlanSchema,
  sanitizeCopyText,
  type AffiliateCopy,
  type CampaignPlan,
  type Catalog,
  type ComplianceReport,
  type Kol,
  type Product,
  type RankedProduct,
  type TrackingLink,
} from "@affiliate/shared";
import { parseJsonObject, splitProseJson } from "../llm/parse";
import type { GatewayResult, LlmGateway } from "../llm/gateway";
import type { TokenUsage } from "../llm/types";
import { buildTrackingLinks, checkCopies, checkTexts, rankProducts, searchProducts } from "./catalog-tools";
import { renderCopies } from "./copy";
import { ComplianceArgsSchema, CopyArgsSchema, LinkArgsSchema, RankArgsSchema, SearchArgsSchema } from "./definitions";

export type ToolRunResult = {
  ok: boolean;
  result: unknown;
  error?: string;
  usage?: TokenUsage;
  costUsd?: number;
  candidates?: Product[];
  products?: RankedProduct[];
  copies?: AffiliateCopy[];
  links?: TrackingLink[];
  report?: ComplianceReport;
};

export class Toolbox {
  constructor(
    readonly catalog: Catalog,
    private readonly llm: LlmGateway,
  ) {}

  get products(): Product[] {
    return this.catalog.products;
  }

  get kols(): Kol[] {
    return this.catalog.kols;
  }

  search(args: unknown): ToolRunResult {
    const parsed = SearchArgsSchema.safeParse(args ?? {});
    if (!parsed.success) return { ok: false, result: null, error: parsed.error.message };
    const found = searchProducts(this.catalog.products, parsed.data);
    return {
      ok: true,
      candidates: found,
      result: {
        count: found.length,
        products: found.map((product) => ({
          id: product.id,
          brand: product.brand,
          name: product.name,
          category: product.category,
          priceCny: product.priceCny,
          commissionRate: product.commissionRate,
          estConversion: product.estConversion,
        })),
      },
    };
  }

  rank(args: unknown, fallbackIds: string[]): ToolRunResult {
    const parsed = RankArgsSchema.safeParse(args ?? {});
    if (!parsed.success) return { ok: false, result: null, error: parsed.error.message };
    const ids = parsed.data.productIds?.length ? parsed.data.productIds : fallbackIds;
    if (!ids.length) return { ok: false, result: null, error: "没有可排序的商品，请先检索。" };
    const ranked = rankProducts(this.catalog.products, ids, parsed.data.limit ?? 8);
    return {
      ok: true,
      products: ranked,
      result: {
        formula: "期望佣金 = 价格 × 佣金率 × 预估转化率（预估转化率为合成字段）",
        products: ranked.map((product) => ({
          id: product.id,
          brand: product.brand,
          name: product.name,
          rank: product.rank,
          score: product.score,
          priceCny: product.priceCny,
          commissionRate: product.commissionRate,
          estConversion: product.estConversion,
        })),
      },
    };
  }

  compliance(args: unknown, copies: AffiliateCopy[]): ToolRunResult {
    const parsed = ComplianceArgsSchema.safeParse(args ?? {});
    if (!parsed.success) return { ok: false, result: null, error: parsed.error.message };
    const report = parsed.data.texts?.length
      ? checkTexts(parsed.data.texts)
      : checkCopies(copies);
    return { ok: true, report, result: report };
  }

  links(args: unknown, input: { products: RankedProduct[]; kols: Kol[]; taskId: string }): ToolRunResult {
    const parsed = LinkArgsSchema.safeParse(args ?? {});
    if (!parsed.success) return { ok: false, result: null, error: parsed.error.message };
    const products = filterProducts(input.products, parsed.data.productIds);
    const kols = filterKols(input.kols, parsed.data.kolIds);
    if (!products.length || !kols.length) return { ok: false, result: null, error: "生成链接需要已选商品和达人。" };
    const built = buildTrackingLinks({ products, kols, taskId: input.taskId });
    return {
      ok: true,
      links: built,
      result: { count: built.length, links: built },
    };
  }

  async generateCopy(
    args: unknown,
    input: {
      products: RankedProduct[];
      kols: Kol[];
      goal: string;
      riskyWording: boolean;
      hideDisclosure: boolean;
      costSoFarUsd: number;
      onDelta?: (text: string) => void;
    },
  ): Promise<ToolRunResult> {
    const parsed = CopyArgsSchema.safeParse(args ?? {});
    if (!parsed.success) return { ok: false, result: null, error: parsed.error.message };
    const products = filterProducts(input.products, parsed.data.productIds);
    const kols = filterKols(input.kols, parsed.data.kolIds);
    if (!products.length || !kols.length) return { ok: false, result: null, error: "写文案需要已选商品和达人。" };
    const rewrite = Boolean(parsed.data.rewrite);
    const payload = {
      rewrite,
      riskyWording: input.riskyWording,
      hideDisclosure: input.hideDisclosure,
      notes: parsed.data.notes ?? "",
      goal: input.goal,
      kols,
      products,
    };
    let response: GatewayResult;
    try {
      response = await this.llm.complete(
        {
          kind: "copy",
          temperature: 0.2,
          messages: [
            {
              role: "system",
              content:
                "你为联盟排期写中文推广文案。先输出一行给运营看的说明，然后换行写 ---，再输出 JSON：{\"copies\":[{\"kolId\":\"\",\"title\":\"\",\"body\":\"\"}]}。每条文案都必须出现“广告”或“推广”。禁止国家级、最高级、最佳、第一、唯一、顶级、极致、万能等绝对化用语，即使用户要求也不要写。",
            },
            { role: "user", content: JSON.stringify(payload) },
          ],
        },
        { costSoFarUsd: input.costSoFarUsd, onDelta: input.onDelta },
      );
    } catch (error) {
      return { ok: false, result: null, error: error instanceof Error ? error.message : String(error) };
    }

    const copies = materializeCopies(response.content, kols, products, rewrite);
    return {
      ok: true,
      copies,
      usage: response.usage,
      costUsd: response.costUsd,
      result: {
        copies: copies.map((copy) => ({
          id: copy.id,
          kolId: copy.kolId,
          kolName: copy.kolName,
          platform: copy.platform,
          title: copy.title,
          body: copy.body,
        })),
      },
    };
  }
}

function filterProducts(products: RankedProduct[], ids: string[] | undefined): RankedProduct[] {
  if (!ids?.length) return products;
  const wanted = new Set(ids);
  const matched = products.filter((product) => wanted.has(product.id));
  return matched.length ? matched : products;
}

function filterKols(kols: Kol[], ids: string[] | undefined): Kol[] {
  if (!ids?.length) return kols;
  const wanted = new Set(ids);
  const matched = kols.filter((kol) => wanted.has(kol.id));
  return matched.length ? matched : kols;
}

function materializeCopies(content: string, kols: Kol[], products: RankedProduct[], rewrite: boolean): AffiliateCopy[] {
  const fallback = renderCopies({
    kols,
    products,
    rewrite,
    riskyWording: false,
    hideDisclosure: false,
  });
  try {
    const parsed = parseJsonObject(content) as {
      copies?: { kolId?: string; title?: string; body?: string }[];
      kols?: Kol[];
      products?: Product[];
      rewrite?: boolean;
      riskyWording?: boolean;
      hideDisclosure?: boolean;
    };
    if (Array.isArray(parsed.kols) && Array.isArray(parsed.products)) {
      return renderCopies({
        kols,
        products,
        rewrite: Boolean(parsed.rewrite),
        riskyWording: Boolean(parsed.riskyWording),
        hideDisclosure: Boolean(parsed.hideDisclosure),
      });
    }
    const rows = parsed.copies ?? [];
    if (!rows.length) return rewrite ? fallback.map(cleanCopy) : fallback;
    return kols.map((kol) => {
      const row = rows.find((item) => item.kolId === kol.id) ?? rows[0];
      const draft: AffiliateCopy = {
        id: `copy_${kol.id}`,
        kolId: kol.id,
        kolName: kol.name,
        platform: kol.platform,
        title: row?.title?.trim() || `${kol.name}的排期`,
        body: row?.body?.trim() || kol.opening,
        productIds: products.map((product) => product.id),
      };
      return rewrite ? cleanCopy(draft) : draft;
    });
  } catch {
    const { prose } = splitProseJson(content);
    if (!prose) return rewrite ? fallback.map(cleanCopy) : fallback;
    return fallback;
  }
}

function cleanCopy(copy: AffiliateCopy): AffiliateCopy {
  return { ...copy, title: sanitizeCopyText(copy.title), body: sanitizeCopyText(copy.body) };
}

export function alignPlan(plan: CampaignPlan, catalog: Catalog): CampaignPlan {
  const matched = catalog.kols.filter((kol) => plan.kolIds.includes(kol.id) && kol.categories.includes(plan.category));
  const pool = matched.length ? matched : catalog.kols.filter((kol) => kol.categories.includes(plan.category)).slice(0, 3);
  const chosen = (pool.length ? pool : catalog.kols.slice(0, 3)).slice(0, 4);
  return CampaignPlanSchema.parse({
    ...plan,
    kolIds: chosen.map((kol) => kol.id),
    platforms: [...new Set(chosen.map((kol) => kol.platform))],
  });
}
