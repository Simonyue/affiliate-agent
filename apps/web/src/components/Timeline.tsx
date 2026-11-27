import { TOOL_LABELS, type StoredEvent, type ToolName } from "@affiliate/shared";

type ToolCall = Extract<StoredEvent, { type: "tool_call" }>;
type ToolResult = Extract<StoredEvent, { type: "tool_result" }>;

type Block =
  | { kind: "step"; event: Extract<StoredEvent, { type: "step" }> }
  | { kind: "tool"; call: ToolCall; result?: ToolResult }
  | { kind: "compliance"; event: Extract<StoredEvent, { type: "compliance" }> }
  | { kind: "marker"; title: string; detail?: string }
  | { kind: "error"; message: string };

export function Timeline({ events }: { events: StoredEvent[] }) {
  const blocks = toBlocks(events);
  if (!blocks.length) {
    return <p className="text-sm text-muted">时间线会在代理开始工作后出现在这里。</p>;
  }
  return (
    <ol data-testid="timeline" className="rail space-y-4 pl-8">
      {blocks.map((block, index) => (
        <li key={index} className="relative">
          <span className="absolute -left-8 top-1.5 h-2.5 w-2.5 rounded-full border border-ink bg-panel" />
          {block.kind === "step" ? (
            <div>
              <p className="text-sm font-medium">{block.event.title}</p>
              {block.event.detail ? <p className="mt-1 text-sm leading-6 text-muted">{block.event.detail}</p> : null}
            </div>
          ) : null}
          {block.kind === "marker" ? (
            <div>
              <p className="text-sm font-medium">{block.title}</p>
              {block.detail ? <p className="mt-1 text-sm text-muted">{block.detail}</p> : null}
            </div>
          ) : null}
          {block.kind === "error" ? <p className="text-sm text-danger">{block.message}</p> : null}
          {block.kind === "compliance" ? <ComplianceBlock event={block.event} /> : null}
          {block.kind === "tool" ? <ToolBlock call={block.call} result={block.result} /> : null}
        </li>
      ))}
    </ol>
  );
}

function ComplianceBlock({ event }: { event: Extract<StoredEvent, { type: "compliance" }> }) {
  return (
    <div className={`rounded-2xl border px-3 py-2 ${event.report.ok ? "border-accent/30 bg-accent-soft/50" : "border-danger/20 bg-danger-soft/60"}`}>
      <p className="text-sm font-medium">{event.report.ok ? `合规通过 · 第 ${event.pass} 次` : `合规未通过 · 第 ${event.pass} 次`}</p>
      {event.report.findings.length ? (
        <ul className="mt-1 space-y-1 text-xs leading-5 text-danger">
          {event.report.findings.slice(0, 6).map((finding, index) => (
            <li key={index}>
              {finding.kind === "absolute_term" ? `「${finding.term}」` : "缺少广告披露"} {finding.excerpt}
              <span className="text-muted"> · {finding.basis}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-xs text-muted">没有绝对化用语，且包含广告或推广披露。</p>
      )}
    </div>
  );
}

function ToolBlock({ call, result }: { call: ToolCall; result?: ToolResult }) {
  return (
    <details className="rounded-2xl border border-line bg-panel px-3 py-2" open={!result}>
      <summary className="cursor-pointer text-sm font-medium">
        {TOOL_LABELS[call.name as ToolName] ?? call.name}
        <span className="ml-2 text-xs font-normal text-muted">{result ? (result.ok ? "完成" : "失败") : "进行中"}</span>
      </summary>
      <div className="mt-2 grid gap-2">
        <pre className="mono max-h-40 overflow-auto rounded-xl bg-paper p-2 text-[11px] leading-5 text-muted">{stringify(call.args)}</pre>
        {result ? (
          <pre className="mono max-h-56 overflow-auto rounded-xl bg-paper p-2 text-[11px] leading-5">{stringify(result.result)}</pre>
        ) : null}
      </div>
    </details>
  );
}

function toBlocks(events: StoredEvent[]): Block[] {
  const blocks: Block[] = [];
  const tools = new Map<string, Extract<Block, { kind: "tool" }>>();
  for (const event of events) {
    if (event.type === "step") blocks.push({ kind: "step", event });
    if (event.type === "tool_call") {
      const block: Extract<Block, { kind: "tool" }> = { kind: "tool", call: event };
      tools.set(event.callId, block);
      blocks.push(block);
    }
    if (event.type === "tool_result") {
      const block = tools.get(event.callId);
      if (block) block.result = event;
    }
    if (event.type === "compliance") blocks.push({ kind: "compliance", event });
    if (event.type === "approval_required") {
      blocks.push({
        kind: "marker",
        title: event.stage === "plan" ? "等待确认方案" : "等待确认发布",
        detail: event.plan?.summary,
      });
    }
    if (event.type === "approval_received") {
      const label = event.decision.action === "approve" ? "已批准" : event.decision.action === "edit" ? "已提交修改" : "已驳回";
      blocks.push({ kind: "marker", title: label, detail: event.decision.comment });
    }
    if (event.type === "error") blocks.push({ kind: "error", message: event.message });
  }
  return blocks;
}

function stringify(value: unknown): string {
  return JSON.stringify(value, null, 2);
}
