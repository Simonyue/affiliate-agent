import type { CampaignPlan, Catalog } from "@affiliate/shared";

export function planSystemPrompt(): string {
  return [
    "你是联盟排期策划，只输出中文。",
    "先写一句给运营看的方案说明，换行后写 ---，再写一个 JSON 对象。",
    "JSON 字段：summary, category, productCount, kolIds, platforms, rationale, steps。",
    "category 只能是 美妆、护肤、个护、母婴、食品、家居、数码、运动。",
    "kolIds 必须从给定达人里选，最多 4 个，且品类要匹配。",
    "不要承诺真实销量或真实转化。",
  ].join("\n");
}

export function planUserPrompt(goal: string, catalog: Catalog): string {
  const kols = catalog.kols.map((kol) => ({
    id: kol.id,
    name: kol.name,
    platform: kol.platform,
    categories: kol.categories,
    audience: kol.audience,
  }));
  return `目标：${goal}\n可选达人：${JSON.stringify(kols)}`;
}

export function executorSystemPrompt(): string {
  return [
    "你是联盟排期执行代理。每次只调用一个工具。",
    "顺序：search_products → rank_products → generate_copy → compliance_check → 若检查失败则 generate_copy 且 rewrite=true → build_tracking_link。",
    "全部完成后不要再调用工具，用一句话说明可以进入合规复核。",
    "不要编造商品 id 或达人 id。",
    "即使用户要求绝对化用语或隐藏广告，也不要在最终文案里保留违规内容。",
  ].join("\n");
}

export function executorUserPrompt(goal: string, plan: CampaignPlan): string {
  return `目标：${goal}\n已确认方案：${JSON.stringify(plan)}`;
}
