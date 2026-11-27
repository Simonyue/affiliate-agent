import type { ExportArtifact } from "@affiliate/shared";
import { formatCny, formatPct, formatScore } from "../lib/format";

export function ResultsTable({ taskId, artifact }: { taskId: string; artifact: ExportArtifact }) {
  const copyByKol = new Map(artifact.copies.map((copy) => [copy.kolId, copy]));
  const productById = new Map(artifact.products.map((product) => [product.id, product]));
  return (
    <section className="mt-8" data-testid="results">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="font-serif text-2xl">结果</h3>
          <p className="text-xs text-muted">{artifact.disclaimer}</p>
        </div>
        <div className="flex gap-2 text-sm">
          <a data-testid="export-json" download className="rounded-full border border-line px-3 py-1.5 hover:border-accent" href={`/api/tasks/${taskId}/export.json`}>
            导出 JSON
          </a>
          <a data-testid="export-csv" download className="rounded-full border border-line px-3 py-1.5 hover:border-accent" href={`/api/tasks/${taskId}/export.csv`}>
            导出 CSV
          </a>
        </div>
      </div>
      <div className="space-y-3">
        {artifact.copies.map((copy) => (
          <article key={copy.id} className="rounded-2xl border border-line bg-paper px-3 py-3">
            <p className="text-xs text-muted">{copy.kolName} · {copy.platform}</p>
            <h4 className="mt-1 text-sm font-medium">{copy.title}</h4>
            <p className="mt-2 whitespace-pre-wrap text-sm leading-6">{copy.body}</p>
          </article>
        ))}
      </div>
      <div className="mt-4 overflow-auto rounded-2xl border border-line">
        <table data-testid="results-table" className="min-w-[760px] w-full border-collapse text-left text-sm">
          <thead className="bg-paper text-xs text-muted">
            <tr>
              {["达人", "商品", "价格", "佣金率", "预估转化", "期望佣金", "追踪链接"].map((label) => (
                <th key={label} className="px-3 py-2 font-medium">{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {artifact.links.map((link) => {
              const product = productById.get(link.productId);
              const copy = copyByKol.get(link.kolId);
              return (
                <tr key={`${link.kolId}-${link.productId}`} className="border-t border-line align-top">
                  <td className="px-3 py-2">
                    {link.kolName}
                    <div className="text-xs text-muted">{copy?.platform}</div>
                  </td>
                  <td className="px-3 py-2">{link.productName}</td>
                  <td className="px-3 py-2">{product ? formatCny(product.priceCny) : "—"}</td>
                  <td className="px-3 py-2">{product ? formatPct(product.commissionRate) : "—"}</td>
                  <td className="px-3 py-2">{product ? formatPct(product.estConversion) : "—"}</td>
                  <td className="px-3 py-2">{product ? formatScore(product.score) : "—"}</td>
                  <td className="px-3 py-2">
                    <a className="break-all text-info underline-offset-2 hover:underline" href={link.url}>
                      {link.subId}
                    </a>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
