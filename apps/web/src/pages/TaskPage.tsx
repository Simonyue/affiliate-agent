import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { STATUS_LABELS, type ApprovalDecision, type CostLedger, type ExportArtifact, type StoredEvent, type TaskStatus } from "@affiliate/shared";
import { ApprovalCard } from "../components/ApprovalCard";
import { ResultsTable } from "../components/ResultsTable";
import { Timeline } from "../components/Timeline";
import { Button } from "../components/ui/button";
import { api } from "../lib/api";
import { formatUsd } from "../lib/format";

export function TaskPage() {
  const { id = "" } = useParams();
  const client = useQueryClient();
  const taskQuery = useQuery({ queryKey: ["task", id], queryFn: () => api.task(id), enabled: Boolean(id) });
  const catalog = useQuery({ queryKey: ["catalog"], queryFn: api.catalog });
  const [events, setEvents] = useState<StoredEvent[]>([]);
  const [live, setLive] = useState("连接中");
  const [pane, setPane] = useState<"chat" | "timeline">("chat");

  useEffect(() => {
    if (!taskQuery.data) return;
    setEvents((current) => (current.length ? current : taskQuery.data.events));
  }, [taskQuery.data]);

  useEffect(() => {
    if (!id) return;
    let stopped = false;
    let source: EventSource | null = null;
    let after = 0;
    let timer = 0;
    const connect = () => {
      source = new EventSource(`/api/tasks/${id}/stream?after=${after}`);
      source.onopen = () => setLive("实时");
      source.onmessage = (message) => {
        const event = JSON.parse(message.data) as StoredEvent;
        after = event.seq;
        setEvents((current) => (current.some((item) => item.seq === event.seq) ? current : [...current, event]));
        if (event.type === "done" || event.type === "approval_required" || event.type === "artifact") {
          void client.invalidateQueries({ queryKey: ["task", id] });
          void client.invalidateQueries({ queryKey: ["tasks"] });
        }
      };
      source.onerror = () => {
        source?.close();
        if (stopped) return;
        setLive("重连中");
        timer = window.setTimeout(connect, 800);
      };
    };
    connect();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      source?.close();
    };
  }, [id, client]);

  const approve = useMutation({
    mutationFn: (decision: ApprovalDecision) => api.approve(id, decision),
  });
  const resume = useMutation({
    mutationFn: () => api.resume(id),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["task", id] }),
  });

  const view = useMemo(() => derive(events), [events]);
  const task = taskQuery.data?.task;
  const artifact = view.artifact ?? task?.artifact ?? null;
  const cost = view.cost ?? task?.cost;
  const status = view.done ?? task?.status;

  return (
    <main className="mx-auto max-w-7xl px-4 py-4 md:px-6">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <Link to="/" className="text-sm text-muted hover:text-ink">
          ← 全部任务
        </Link>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <span>{status ? STATUS_LABELS[status] : "读取中"}</span>
          <span>流 {live}</span>
          <span>{cost ? `${formatUsd(cost.usd)} · ${cost.llmCalls} 次模型 · ${cost.inputTokens + cost.outputTokens} tokens` : ""}</span>
        </div>
      </div>
      {taskQuery.isLoading ? <p className="text-sm text-muted">正在打开任务…</p> : null}
      {taskQuery.error ? <p className="text-sm text-danger">{taskQuery.error.message}</p> : null}
      <div className="mb-3 grid grid-cols-2 gap-2 lg:hidden">
        <Button variant={pane === "chat" ? "primary" : "quiet"} onClick={() => setPane("chat")}>
          对话
        </Button>
        <Button variant={pane === "timeline" ? "primary" : "quiet"} onClick={() => setPane("timeline")}>
          时间线
        </Button>
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(320px,420px)_1fr]">
        <section className={`${pane === "chat" ? "block" : "hidden"} lg:block`}>
          <div className="rounded-3xl border border-line bg-panel p-4">
            <p className="text-xs tracking-[0.14em] text-muted">目标</p>
            <p className="mt-2 text-sm leading-6">{task?.goal ?? "…"}</p>
            {view.planText ? (
              <p className="mt-4 border-t border-line pt-4 text-sm leading-6">
                {view.planText}
                {status === "planning" ? <span className="ml-1 inline-block h-4 w-1.5 animate-pulse bg-accent align-middle" /> : null}
              </p>
            ) : null}
            <div className="mt-4 space-y-3">
              {view.pending ? (
                <ApprovalCard event={view.pending} kols={catalog.data?.kols ?? []} pending={approve.isPending} onSubmit={(decision) => approve.mutate(decision)} />
              ) : null}
              {approve.error ? <p className="text-sm text-danger">{approve.error.message}</p> : null}
              {view.error ? <p className="rounded-2xl bg-danger-soft px-3 py-2 text-sm text-danger">{view.error}</p> : null}
              {status === "failed" ? (
                <Button variant="quiet" disabled={resume.isPending} onClick={() => resume.mutate()}>
                  从检查点继续
                </Button>
              ) : null}
              {status === "completed" ? <p className="text-sm text-accent">导出已经准备好，在右侧结果里下载。</p> : null}
              {status === "rejected" ? <p className="text-sm text-warn">这个任务已驳回，不会继续调用工具。</p> : null}
              {!view.pending && status && status !== "completed" && status !== "failed" && status !== "rejected" ? (
                <p className="text-sm text-muted">执行中。完成后会在这里请你确认。</p>
              ) : null}
            </div>
          </div>
        </section>
        <section className={`${pane === "timeline" ? "block" : "hidden"} rounded-3xl border border-line bg-panel p-4 lg:block`}>
          <div className="mb-4 flex items-baseline justify-between">
            <h2 className="font-serif text-2xl">执行时间线</h2>
            <p className="text-xs text-muted">工具参数和结果都留在事件里</p>
          </div>
          <Timeline events={events} />
          {artifact ? <ResultsTable taskId={id} artifact={artifact} /> : <p className="mt-8 text-sm text-muted">结果会在你批准发布后出现。</p>}
        </section>
      </div>
    </main>
  );
}

function derive(events: StoredEvent[]) {
  let planText = "";
  let pending: Extract<StoredEvent, { type: "approval_required" }> | null = null;
  let cost: CostLedger | null = null;
  let artifact: ExportArtifact | null = null;
  let error: string | null = null;
  let done: TaskStatus | null = null;
  for (const event of events) {
    if (event.type === "token" && event.channel === "plan") planText += event.text;
    if (event.type === "approval_required") pending = event;
    if (event.type === "approval_received") pending = null;
    if (event.type === "cost") cost = event.cost;
    if (event.type === "artifact") artifact = event.artifact;
    if (event.type === "error") error = event.message;
    if (event.type === "done") done = event.status;
  }
  return { planText, pending, cost, artifact, error, done };
}
