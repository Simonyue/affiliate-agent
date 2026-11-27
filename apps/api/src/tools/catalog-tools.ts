import {
  expectedCommission,
  inspectCopies,
  inspectText,
  platformUtmSource,
  type AffiliateCopy,
  type ComplianceReport,
  type Kol,
  type Product,
  type RankedProduct,
  type TrackingLink,
} from "@affiliate/shared";

export function searchProducts(catalog: Product[], args: { category?: string; keyword?: string; minCommission?: number; limit?: number }): Product[] {
  const keyword = args.keyword?.trim().toLowerCase();
  return catalog
    .filter((product) => (args.category ? product.category === args.category : true))
    .filter((product) => (args.minCommission == null ? true : product.commissionRate >= args.minCommission))
    .filter((product) => {
      if (!keyword) return true;
      const haystack = `${product.brand} ${product.name} ${product.tags.join(" ")}`.toLowerCase();
      return haystack.includes(keyword);
    })
    .slice(0, args.limit ?? 20);
}

export function rankProducts(catalog: Product[], ids: string[], limit: number): RankedProduct[] {
  const byId = new Map(catalog.map((product) => [product.id, product]));
  const selected = ids.map((id) => byId.get(id)).filter((product): product is Product => Boolean(product));
  const source = selected.length ? selected : catalog;
  return source
    .map((product) => ({
      ...product,
      score: expectedCommission(product.priceCny, product.commissionRate, product.estConversion),
    }))
    .sort((left, right) => right.score - left.score || left.id.localeCompare(right.id))
    .slice(0, limit)
    .map((product, index) => ({ ...product, rank: index + 1 }));
}

export function checkTexts(texts: { id: string; text: string }[], now = new Date().toISOString()): ComplianceReport {
  const findings = texts.flatMap((item) => inspectText(item.id, item.text));
  return { ok: findings.length === 0, findings, checkedAt: now };
}

export function checkCopies(copies: AffiliateCopy[], now?: string): ComplianceReport {
  return inspectCopies(copies, now);
}

export function buildTrackingLinks(input: {
  products: RankedProduct[];
  kols: Kol[];
  taskId: string;
}): TrackingLink[] {
  const links: TrackingLink[] = [];
  for (const kol of input.kols) {
    for (const product of input.products) {
      const url = new URL(`https://go.chengguang.example/p/${product.id}`);
      url.searchParams.set("utm_source", platformUtmSource(kol.platform));
      url.searchParams.set("utm_medium", "affiliate");
      url.searchParams.set("utm_campaign", input.taskId);
      url.searchParams.set("utm_content", kol.id);
      url.searchParams.set("sub_id", kol.id);
      links.push({
        productId: product.id,
        productName: `${product.brand} ${product.name}`,
        kolId: kol.id,
        kolName: kol.name,
        subId: kol.id,
        url: url.toString(),
      });
    }
  }
  return links;
}
