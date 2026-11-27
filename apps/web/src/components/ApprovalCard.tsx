import { useState } from "react";
import { CATEGORIES, type ApprovalDecision, type Kol, type StoredEvent } from "@affiliate/shared";
import { Button } from "./ui/button";

type ApprovalEvent = Extract<StoredEvent, { type: "approval_required" }>;

export function ApprovalCard({
  event,
  kols,
  pending,
  onSubmit,
}: {
  event: ApprovalEvent;
  kols: Kol[];
  pending: boolean;
  onSubmit: (decision: ApprovalDecision) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [comment, setComment] = useState("");
  const plan = event.plan;
  const [summary, setSummary] = useState(plan?.summary ?? "");
  const [category, setCategory] = useState(plan?.category ?? "美妆");
  const [productCount, setProductCount] = useState(plan?.productCount ?? 8);
  const [bodies, setBodies] = useState<Record<string, string>>(
    Object.fromEntries((event.copies ?? []).map((copy) => [copy.id, copy.body])),
  );

  if (event.stage === "plan" && plan) {
    return (
      <article data-testid="approval-plan" className="rounded-2xl border border-accent/30 bg-accent-soft/40 p-4">
        <p className="text-xs tracking-[0.14em] text-accent">方案待确认</p>
        {editing ? (
          <div className="mt-3 space-y-3">
            <label className="block text-xs text-muted">
              摘要
              <textarea value={summary} onChange={(e) => setSummary(e.target.value)} rows={3} className="mt-1 w-full rounded-xl border border-line bg-panel px-3 py-2 text-sm" />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="text-xs text-muted">
                品类
                <select value={category} onChange={(e) => setCategory(e.target.value as typeof category)} className="mt-1 w-full rounded-xl border border-line bg-panel px-3 py-2 text-sm">
                  {CATEGORIES.map((item) => (
                    <option key={item}>{item}</option>
                  ))}
                </select>
              </label>
              <label className="text-xs text-muted">
                商品数量
                <input type="number" min={1} max={12} value={productCount} onChange={(e) => setProductCount(Number(e.target.value))} className="mt-1 w-full rounded-xl border border-line bg-panel px-3 py-2 text-sm" />
              </label>
            </div>
          </div>
        ) : (
          <>
            <h3 className="mt-2 font-serif text-2xl leading-snug">{plan.summary}</h3>
            <p className="mt-2 text-sm leading-6 text-muted">{plan.rationale}</p>
            <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
              <div>
                <dt className="text-xs text-muted">品类</dt>
                <dd>{plan.category}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">数量</dt>
                <dd>{plan.productCount} 个</dd>
              </div>
              <div className="col-span-2">
                <dt className="text-xs text-muted">达人</dt>
                <dd>{plan.kolIds.map((id) => kols.find((kol) => kol.id === id)?.name ?? id).join("、")}</dd>
              </div>
            </dl>
          </>
        )}
        <label className="mt-3 block text-xs text-muted">
          给代理的备注
          <input value={comment} onChange={(e) => setComment(e.target.value)} className="mt-1 w-full rounded-xl border border-line bg-panel px-3 py-2 text-sm" placeholder="可选" />
        </label>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            data-testid="approve-plan"
            disabled={pending}
            onClick={() =>
              onSubmit(
                editing
                  ? { stage: "plan", action: "edit", comment, plan: { ...plan, summary, category, productCount } }
                  : { stage: "plan", action: "approve", comment },
              )
            }
          >
            {editing ? "按修改后的方案执行" : "批准执行"}
          </Button>
          <Button variant="quiet" disabled={pending} onClick={() => setEditing((value) => !value)}>
            {editing ? "取消修改" : "修改方案"}
          </Button>
          <Button data-testid="reject-plan" variant="danger" disabled={pending} onClick={() => onSubmit({ stage: "plan", action: "reject", comment })}>
            驳回
          </Button>
        </div>
      </article>
    );
  }

  const findings = event.compliance?.findings ?? [];
  return (
    <article data-testid="approval-publish" className="rounded-2xl border border-warn/30 bg-warn-soft/50 p-4">
      <p className="text-xs tracking-[0.14em] text-warn">发布待确认</p>
      <h3 className="mt-2 font-serif text-2xl">文案和追踪链接已经齐了。</h3>
      {findings.length ? (
        <ul className="mt-3 space-y-1 text-sm text-danger">
          {findings.slice(0, 4).map((finding, index) => (
            <li key={`${finding.copyId}-${index}`}>
              {finding.kind === "absolute_term" ? `绝对化用语「${finding.term}」` : "缺少广告披露"} · {finding.excerpt}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-muted">合规复核没有留下违规项。发布后可以导出 CSV 和 JSON。</p>
      )}
      {editing ? (
        <div className="mt-3 space-y-3">
          {(event.copies ?? []).map((copy) => (
            <label key={copy.id} className="block text-xs text-muted">
              {copy.kolName} · {copy.platform}
              <textarea
                value={bodies[copy.id] ?? copy.body}
                onChange={(e) => setBodies((current) => ({ ...current, [copy.id]: e.target.value }))}
                rows={5}
                className="mt-1 w-full rounded-xl border border-line bg-panel px-3 py-2 text-sm leading-6"
              />
            </label>
          ))}
        </div>
      ) : (
        <ul className="mt-3 space-y-2">
          {(event.copies ?? []).map((copy) => (
            <li key={copy.id} className="rounded-xl bg-panel/80 px-3 py-2 text-sm">
              <p className="text-xs text-muted">{copy.kolName} · {copy.platform}</p>
              <p className="mt-1 line-clamp-3 whitespace-pre-wrap leading-6">{copy.body}</p>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          data-testid="approve-publish"
          disabled={pending}
          onClick={() =>
            onSubmit(
              editing
                ? {
                    stage: "publish",
                    action: "edit",
                    comment,
                    copies: (event.copies ?? []).map((copy) => ({ id: copy.id, body: bodies[copy.id] ?? copy.body })),
                  }
                : { stage: "publish", action: "approve", comment },
            )
          }
        >
          {editing ? "提交修改并复核" : findings.length ? "仍要发布" : "批准发布"}
        </Button>
        <Button variant="quiet" disabled={pending} onClick={() => setEditing((value) => !value)}>
          {editing ? "取消修改" : "改文案"}
        </Button>
        <Button data-testid="reject-publish" variant="danger" disabled={pending} onClick={() => onSubmit({ stage: "publish", action: "reject", comment })}>
          驳回
        </Button>
      </div>
    </article>
  );
}
