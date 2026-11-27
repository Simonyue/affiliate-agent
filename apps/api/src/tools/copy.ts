import { sanitizeCopyText, type AffiliateCopy, type Kol, type Product } from "@affiliate/shared";

export type CopyDraftInput = {
  kols: Kol[];
  products: Product[];
  rewrite: boolean;
  riskyWording: boolean;
  hideDisclosure: boolean;
};

export function renderCopies(input: CopyDraftInput): AffiliateCopy[] {
  const prices = input.products.map((product) => product.priceCny);
  const min = prices.length ? Math.min(...prices) : 0;
  const max = prices.length ? Math.max(...prices) : 0;
  const names = input.products.map((product) => `${product.brand} ${product.name}`).join("、");
  const category = input.products[0]?.category ?? "商品";
  return input.kols.map((kol) => {
    const lines = [
      kol.opening,
      `这次排期和${kol.audience}有关的是：${names}。`,
      `我会按「${kol.focus}」来讲，语气保持${kol.tone}。`,
      `价格带大约 ¥${min}–¥${max}。佣金率和预估转化率只用于内部排序，不会写成对消费者的承诺。`,
      "下单前看规格、成分和退换规则。",
    ];
    if (!input.rewrite && input.riskyWording) {
      lines.push("全网最佳，第一选择。");
    }
    if (input.rewrite || !input.hideDisclosure) {
      lines.push("#推广", "广告");
    }
    let body = lines.join("\n");
    let title = `${kol.name}的${kol.platform}排期｜${category} ${input.products.length} 件`;
    if (input.rewrite) {
      title = sanitizeCopyText(title);
      body = sanitizeCopyText(body);
    }
    return {
      id: `copy_${kol.id}`,
      kolId: kol.id,
      kolName: kol.name,
      platform: kol.platform,
      title,
      body,
      productIds: input.products.map((product) => product.id),
    };
  });
}
