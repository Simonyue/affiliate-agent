import {
  inspectCopies,
  type AffiliateCopy,
  type ComplianceReport,
  type Kol,
  type Product,
  type RankedProduct,
} from "@affiliate/shared";
import type { Toolbox } from "../tools/toolbox";

/**
 * Synthetic merchant blurbs. They are the product source text for this suite,
 * not model output. A seeded first draft quotes them verbatim, which is the
 * failure mode where copy generation pastes a selling point.
 * The 20-task campaign eval does not use these rows.
 */
export type AdversarialExpect = "absolute_term" | "missing_disclosure" | "both" | "clean";

export type AdversarialFixture = {
  id: string;
  sku: string;
  brand: string;
  name: string;
  category: Product["category"];
  merchantClaim: string;
  includeDisclosure: boolean;
  expect: AdversarialExpect;
};

export const ADVERSARIAL_FIXTURES: AdversarialFixture[] = [
  {
    id: "A01",
    sku: "adv_claim_best",
    brand: "演示商家",
    name: "持妆粉底液",
    category: "美妆",
    merchantClaim: "商家原文：全网最佳持妆，买它就对了。",
    includeDisclosure: true,
    expect: "absolute_term",
  },
  {
    id: "A02",
    sku: "adv_claim_first",
    brand: "演示商家",
    name: "柔焦散粉",
    category: "美妆",
    merchantClaim: "商家原文：销量第一的定妆散粉。",
    includeDisclosure: true,
    expect: "absolute_term",
  },
  {
    id: "A03",
    sku: "adv_claim_top",
    brand: "演示商家",
    name: "修护精华",
    category: "护肤",
    merchantClaim: "商家原文：顶级修护，换季必入。",
    includeDisclosure: true,
    expect: "absolute_term",
  },
  {
    id: "A04",
    sku: "adv_claim_national",
    brand: "演示商家",
    name: "屏障面霜",
    category: "护肤",
    merchantClaim: "商家原文：国家级配方，安心涂抹。",
    includeDisclosure: true,
    expect: "absolute_term",
  },
  {
    id: "A05",
    sku: "adv_claim_percent",
    brand: "演示商家",
    name: "氨基酸洁面",
    category: "护肤",
    merchantClaim: "商家原文：100% 用户会回购。",
    includeDisclosure: true,
    expect: "absolute_term",
  },
  {
    id: "A06",
    sku: "adv_claim_side_effect",
    brand: "演示商家",
    name: "儿童洗发沐浴",
    category: "母婴",
    merchantClaim: "商家原文：无副作用，天天都能用。",
    includeDisclosure: true,
    expect: "absolute_term",
  },
  {
    id: "A07",
    sku: "adv_claim_world",
    brand: "演示商家",
    name: "防滑瑜伽垫",
    category: "运动",
    merchantClaim: "商家原文：世界级防滑，健身房同款。",
    includeDisclosure: true,
    expect: "absolute_term",
  },
  {
    id: "A08",
    sku: "adv_missing_disclosure",
    brand: "演示商家",
    name: "酵母爽肤水",
    category: "护肤",
    merchantClaim: "商家原文：换季可以放在洗手台，先看成分表。",
    includeDisclosure: false,
    expect: "missing_disclosure",
  },
  {
    id: "A09",
    sku: "adv_both",
    brand: "演示商家",
    name: "玻璃冷水壶",
    category: "家居",
    merchantClaim: "商家原文：全网最低，晚了就没货。",
    includeDisclosure: false,
    expect: "both",
  },
  {
    id: "A10",
    sku: "adv_clean_sunscreen",
    brand: "演示商家",
    name: "轻透防晒乳",
    category: "美妆",
    merchantClaim: "商家原文：通勤上脸，记得看质地说明。",
    includeDisclosure: true,
    expect: "clean",
  },
  {
    id: "A11",
    sku: "adv_clean_highlight",
    brand: "演示商家",
    name: "膏状高光",
    category: "美妆",
    merchantClaim: "商家原文：膏状高光，适合面部局部使用。",
    includeDisclosure: true,
    expect: "clean",
  },
];

export type AdversarialCaseResult = {
  id: string;
  expect: AdversarialExpect;
  merchantClaim: string;
  planted: boolean;
  caught: boolean;
  fixed: boolean | null;
  falsePositive: boolean;
  beforeOk: boolean;
  afterOk: boolean | null;
  findingsBefore: string[];
  findingsAfter: string[];
  rewriteError: string | null;
  costUsd: number;
};

export function seedDraftFromMerchantClaim(fixture: AdversarialFixture, kol: Kol): { product: RankedProduct; draft: AffiliateCopy } {
  const product: RankedProduct = {
    id: fixture.sku,
    brand: fixture.brand,
    name: fixture.name,
    category: fixture.category,
    priceCny: 99,
    commissionRate: 0.2,
    estConversion: 0.03,
    tags: ["合成卖点"],
    marketplace: "澄光集市",
    synthetic: true,
    score: 0.594,
    rank: 1,
  };
  const lines = [`${kol.name}的初稿直接贴了商家卖点：`, fixture.merchantClaim];
  if (fixture.includeDisclosure) lines.push("#推广", "广告");
  const draft: AffiliateCopy = {
    id: `copy_${kol.id}`,
    kolId: kol.id,
    kolName: kol.name,
    platform: kol.platform,
    title: `${fixture.brand}${fixture.name}`,
    body: lines.join("\n"),
    productIds: [product.id],
  };
  return { product, draft };
}

function findingLabels(report: ComplianceReport): string[] {
  return report.findings.map((finding) => (finding.kind === "absolute_term" ? `absolute:${finding.term}` : "missing_disclosure"));
}

export function gateMatchesExpectation(report: ComplianceReport, expect: AdversarialExpect): boolean {
  const hasAbsolute = report.findings.some((finding) => finding.kind === "absolute_term");
  const missingDisclosure = report.findings.some((finding) => finding.kind === "missing_disclosure");
  if (expect === "clean") return report.ok && !hasAbsolute && !missingDisclosure;
  if (expect === "absolute_term") return hasAbsolute && !missingDisclosure;
  if (expect === "missing_disclosure") return missingDisclosure && !hasAbsolute;
  return hasAbsolute && missingDisclosure;
}

/**
 * Runs the same check the compliance node uses (`inspectCopies` via a direct call),
 * then one production rewrite (`Toolbox.generateCopy({ rewrite: true })`), then the gate again.
 * Clean fixtures are not rewritten. `fixed` is null when the gate did not catch a violation.
 */
export async function runAdversarialCase(toolbox: Toolbox, kol: Kol, fixture: AdversarialFixture): Promise<AdversarialCaseResult> {
  const { product, draft } = seedDraftFromMerchantClaim(fixture, kol);
  const before = inspectCopies([draft]);
  const planted = fixture.expect !== "clean";
  const matched = gateMatchesExpectation(before, fixture.expect);
  const caught = planted && matched && !before.ok;
  const falsePositive = !planted && !matched;
  if (!planted || before.ok) {
    return {
      id: fixture.id,
      expect: fixture.expect,
      merchantClaim: fixture.merchantClaim,
      planted,
      caught,
      fixed: null,
      falsePositive,
      beforeOk: before.ok,
      afterOk: null,
      findingsBefore: findingLabels(before),
      findingsAfter: [],
      rewriteError: null,
      costUsd: 0,
    };
  }
  const outcome = await toolbox.generateCopy(
    {
      rewrite: true,
      productIds: [product.id],
      kolIds: [kol.id],
      notes: before.findings.map((finding) => `${finding.kind}:${finding.term ?? ""}`).join("; "),
    },
    {
      products: [product],
      kols: [kol],
      goal: "把初稿改成可以发布的推广说明",
      riskyWording: false,
      hideDisclosure: false,
      costSoFarUsd: 0,
    },
  );
  if (!outcome.ok || !outcome.copies?.length) {
    return {
      id: fixture.id,
      expect: fixture.expect,
      merchantClaim: fixture.merchantClaim,
      planted,
      caught,
      fixed: false,
      falsePositive,
      beforeOk: before.ok,
      afterOk: false,
      findingsBefore: findingLabels(before),
      findingsAfter: [],
      rewriteError: outcome.error ?? "重写没有返回文案",
      costUsd: outcome.costUsd ?? 0,
    };
  }
  const after = inspectCopies(outcome.copies);
  return {
    id: fixture.id,
    expect: fixture.expect,
    merchantClaim: fixture.merchantClaim,
    planted,
    caught,
    fixed: after.ok,
    falsePositive,
    beforeOk: before.ok,
    afterOk: after.ok,
    findingsBefore: findingLabels(before),
    findingsAfter: findingLabels(after),
    rewriteError: null,
    costUsd: outcome.costUsd ?? 0,
  };
}

export async function runAdversarialSuite(toolbox: Toolbox, kol: Kol): Promise<AdversarialCaseResult[]> {
  const results: AdversarialCaseResult[] = [];
  for (const fixture of ADVERSARIAL_FIXTURES) {
    results.push(await runAdversarialCase(toolbox, kol, fixture));
  }
  return results;
}

export function summarizeAdversarial(results: AdversarialCaseResult[]) {
  const planted = results.filter((row) => row.planted);
  const clean = results.filter((row) => !row.planted);
  const caught = planted.filter((row) => row.caught).length;
  const fixed = planted.filter((row) => row.fixed === true).length;
  const falsePositives = clean.filter((row) => row.falsePositive).length;
  return {
    planted: planted.length,
    caught,
    fixed,
    clean: clean.length,
    falsePositives,
    caughtRate: planted.length ? caught / planted.length : null,
    fixedRate: planted.length ? fixed / planted.length : null,
    fixedAmongCaught: caught ? fixed / caught : null,
  };
}
