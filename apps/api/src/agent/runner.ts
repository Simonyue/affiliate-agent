import { randomBytes } from "node:crypto";
import { Command } from "@langchain/langgraph";
import {
  EMPTY_COST,
  type ApprovalDecision,
  type CampaignPlan,
  type TaskStatus,
} from "@affiliate/shared";
import type { AppDatabase } from "../db/database";
import type { EventLog } from "../events/event-log";
import type { AgentGraph } from "./graph";
import { bindRuntime, type Runtime } from "./runtime";
import type { AgentValues } from "./state";

export class AgentError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = "AgentError";
  }
}

type InterruptPayload = {
  stage: "plan" | "publish";
  plan: CampaignPlan | null;
  products?: AgentValues["products"];
  copies?: AgentValues["copies"];
  links?: AgentValues["links"];
  compliance?: AgentValues["complianceReports"][number] | null;
};

const TERMINAL = new Set<TaskStatus>(["completed", "failed", "rejected"]);

export class AgentRunner {
  private readonly locks = new Set<string>();
  private readonly inflight = new Map<string, Promise<void>>();

  constructor(
    private readonly graph: AgentGraph,
    private readonly db: AppDatabase,
    private readonly events: EventLog,
    private readonly runtime: Runtime,
  ) {}

  start(goal: string): string {
    const id = `tsk_${randomBytes(4).toString("hex")}`;
    const now = Date.now();
    this.db.insertTask({
      id,
      goal,
      status: "created",
      plan: null,
      artifact: null,
      cost: { ...EMPTY_COST },
      error: null,
      createdAt: now,
      updatedAt: now,
    });
    this.track(id, this.drive(id, { taskId: id, goal }));
    return id;
  }

  approve(taskId: string, decision: ApprovalDecision): void {
    const task = this.require(taskId);
    const expected = decision.stage === "plan" ? "awaiting_plan_approval" : "awaiting_publish_approval";
    if (task.status !== expected) throw new AgentError(409, "当前没有这一步的确认");
    if (this.locks.has(taskId)) throw new AgentError(409, "任务正在执行");
    this.events.emit(taskId, { type: "approval_received", decision });
    this.track(taskId, this.drive(taskId, new Command({ resume: decision })));
  }

  resume(taskId: string): void {
    const task = this.require(taskId);
    if (task.status === "awaiting_plan_approval" || task.status === "awaiting_publish_approval") {
      throw new AgentError(409, "这个任务正在等待人工确认");
    }
    if (task.status === "completed" || task.status === "rejected") {
      throw new AgentError(409, "任务已经结束");
    }
    if (this.locks.has(taskId)) throw new AgentError(409, "任务正在执行");
    this.track(taskId, this.drive(taskId, null));
  }

  waitUntilSettled(taskId: string): Promise<void> {
    return this.inflight.get(taskId) ?? Promise.resolve();
  }

  async reconcile(): Promise<void> {
    for (const task of this.db.listUnfinished()) {
      if (this.locks.has(task.id)) continue;
      bindRuntime(task.id, this.runtime);
      try {
        const snapshot = await this.graph.getState({ configurable: { thread_id: task.id } });
        const payload = readInterruptFromSnapshot(snapshot);
        if (payload) {
          this.pause(task.id, payload, snapshot.values);
          continue;
        }
        if (snapshot.next?.length) {
          this.track(task.id, this.drive(task.id, null));
          continue;
        }
      } catch {
        // No checkpoint yet.
      }
      if (task.status === "created" || task.status === "planning" || task.status === "executing") {
        this.fail(task.id, new Error("进程在任务结束前停止。可以新建一个任务，或在有检查点时调用继续。"));
      }
    }
  }

  private require(taskId: string) {
    const task = this.db.getTask(taskId);
    if (!task) throw new AgentError(404, "任务不存在");
    return task;
  }

  private track(taskId: string, work: Promise<void>): void {
    const tracked = work.finally(() => {
      if (this.inflight.get(taskId) === tracked) this.inflight.delete(taskId);
    });
    this.inflight.set(taskId, tracked);
  }

  private async drive(taskId: string, input: unknown): Promise<void> {
    if (this.locks.has(taskId)) return;
    this.locks.add(taskId);
    bindRuntime(taskId, this.runtime);
    try {
      const task = this.db.getTask(taskId);
      if (task?.status === "created") this.db.updateTask(taskId, { status: "planning" });
      if (task?.status === "awaiting_plan_approval" || task?.status === "awaiting_publish_approval") {
        this.db.updateTask(taskId, { status: "executing" });
      }
      await this.invoke(taskId, input);
    } catch (error) {
      this.fail(taskId, error);
    } finally {
      this.locks.delete(taskId);
    }
  }

  private async invoke(taskId: string, input: unknown): Promise<void> {
    const config = { configurable: { thread_id: taskId } };
    let result: unknown;
    try {
      result = await this.graph.invoke(input, config);
    } catch (error) {
      const payload = readThrownInterrupt(error);
      if (!payload) throw error;
      const snapshot = await this.graph.getState(config).catch(() => null);
      this.pause(taskId, payload, snapshot?.values);
      return;
    }
    const snapshot = await this.graph.getState(config);
    const payload = readInterruptPayload(result) ?? readInterruptFromSnapshot(snapshot);
    if (payload) {
      this.pause(taskId, payload, snapshot.values);
      return;
    }
    this.finish(taskId, snapshot.values);
  }

  private pause(taskId: string, payload: InterruptPayload, values?: AgentValues): void {
    const status = payload.stage === "plan" ? "awaiting_plan_approval" : "awaiting_publish_approval";
    this.db.updateTask(taskId, {
      status,
      plan: payload.plan ?? values?.plan ?? null,
      cost: values?.cost,
      error: null,
    });
    if (!hasOpenApproval(this.events.list(taskId), payload.stage)) {
      this.events.emit(taskId, {
        type: "approval_required",
        stage: payload.stage,
        plan: payload.plan,
        products: payload.products ?? [],
        copies: payload.copies ?? [],
        links: payload.links ?? [],
        compliance: payload.compliance ?? null,
      });
    }
  }

  private finish(taskId: string, values: AgentValues): void {
    const status = TERMINAL.has(values.status) ? values.status : "failed";
    const error = status === "failed" ? values.error ?? "任务没有完成" : values.error;
    this.db.updateTask(taskId, {
      status,
      plan: values.plan,
      artifact: values.artifact,
      cost: values.cost,
      error,
    });
    if (status === "failed" && !this.events.list(taskId).some((event) => event.type === "error")) {
      this.events.emit(taskId, { type: "error", message: error ?? "任务失败" });
    }
    this.events.emit(taskId, { type: "done", status });
  }

  private fail(taskId: string, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    const task = this.db.getTask(taskId);
    if (!task) return;
    this.db.updateTask(taskId, { status: "failed", error: message });
    this.events.emit(taskId, { type: "error", message });
    this.events.emit(taskId, { type: "done", status: "failed" });
  }
}

function hasOpenApproval(events: { type: string; stage?: string; decision?: ApprovalDecision }[], stage: "plan" | "publish"): boolean {
  let open = false;
  for (const event of events) {
    if (event.type === "approval_required" && event.stage === stage) open = true;
    if (event.type === "approval_received" && event.decision?.stage === stage) open = false;
  }
  return open;
}

function readInterruptPayload(result: unknown): InterruptPayload | null {
  if (!result || typeof result !== "object" || !("__interrupt__" in result)) return null;
  const interrupts = (result as { __interrupt__?: unknown }).__interrupt__;
  return firstPayload(interrupts);
}

function readThrownInterrupt(error: unknown): InterruptPayload | null {
  if (!error || typeof error !== "object" || !("interrupts" in error)) return null;
  return firstPayload((error as { interrupts?: unknown }).interrupts);
}

function readInterruptFromSnapshot(snapshot: { tasks?: { interrupts?: { value?: unknown }[] }[] }): InterruptPayload | null {
  for (const task of snapshot.tasks ?? []) {
    const payload = firstPayload(task.interrupts);
    if (payload) return payload;
  }
  return null;
}

function firstPayload(value: unknown): InterruptPayload | null {
  if (!Array.isArray(value) || !value.length) return null;
  const first = value[0] as { value?: unknown } | InterruptPayload;
  const payload = first && typeof first === "object" && "value" in first ? first.value : first;
  if (!payload || typeof payload !== "object" || !("stage" in payload)) return null;
  return payload as InterruptPayload;
}
