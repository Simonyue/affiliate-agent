import type { ExportArtifact } from "./schemas";

function cell(value: string | number): string {
  const text = String(value);
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function artifactToCsv(artifact: ExportArtifact): string {
  const header = [
    "达人",
    "平台",
    "商品",
    "品牌",
    "价格人民币",
    "佣金率",
    "预估转化率",
    "期望佣金",
    "追踪链接",
    "sub_id",
    "文案标题",
    "文案正文",
  ];
  const copyByKol = new Map(artifact.copies.map((copy) => [copy.kolId, copy]));
  const productById = new Map(artifact.products.map((product) => [product.id, product]));
  const rows = artifact.links.map((link) => {
    const product = productById.get(link.productId);
    const copy = copyByKol.get(link.kolId);
    return [
      link.kolName,
      copy?.platform ?? "",
      link.productName,
      product?.brand ?? "",
      product?.priceCny ?? "",
      product?.commissionRate ?? "",
      product?.estConversion ?? "",
      product?.score ?? "",
      link.url,
      link.subId,
      copy?.title ?? "",
      copy?.body ?? "",
    ].map(cell);
  });
  return `\uFEFF${[header.join(","), ...rows.map((row) => row.join(","))].join("\n")}\n`;
}
