import {
  ARTIFACT_DISCLAIMER,
  ApprovalDecisionSchema,
  CampaignPlanSchema,
  ExportArtifactSchema,
  parseGoalHints,
  type AffiliateCopy,
  type ApprovalDecision,
  type CampaignPlan,
  type CostLedger,
  type TaskEventBody,
} from "@affiliate/shared";
import { interrupt } from "@langchain/langgraph";
import { getRuntime } from "./runtime";
import { guardrailReason, isStuckLoop, stableSignature } from "./guardrails";
import { executorSystemPrompt, executorUserPrompt, planSystemPrompt, planUserPrompt } from "./prompts";
import type { AgentValues, ToolTraceEntry } from "./state";
import { splitProseJson } from "../llm/parse";
import { CostCapError, type TokenUsage } from "../llm/types";
import { isToolName, TOOL_DEFINITIONS } from "../tools/definitions";
import { alignPlan, type ToolRunResult } from "../tools/toolbox";
import { checkCopies } from "../tools/catalog-tools";
import type { GraphConfig } from "./runtime-config";

function emit(config: GraphConfig, body: TaskEventBody): void {
  const taskId = requireThread(config);
  getRuntime(taskId).events.emit(taskId, body);
}

function requireThread(config: GraphConfig): string {
  const taskId = config.configurable?.thread_id;
  if (!taskId) throw new Error("thread_id missing");
  return taskId;
}

function costDelta(usage: TokenUsage | undefined, usd: number, calls = 1): CostLedger {
  return {
    inputTokens: usage?.inputTokens ?? 0,
    outputTokens: usage?.outputTokens ?? 0,
    cacheReadTokens: usage?.cacheReadTokens ?? 0,
    usd,
    llmCalls: calls,
  };
}

function addCost(base: CostLedger, delta: CostLedger): CostLedger {
  return {
    inputTokens: base.inputTokens + delta.inputTokens,
    outputTokens: base.outputTokens + delta.outputTokens,
    cacheReadTokens: base.cacheReadTokens + delta.cacheReadTokens,
    usd: Math.round((base.usd + delta.usd) * 1_000_000) / 1_000_000,
    llmCalls: base.llmCalls + delta.llmCalls,
  };
}

export async function intake(state: AgentValues, config: GraphConfig): Promise<Partial<AgentValues>> {
  emit(config, { type: "step", step: "intake", title: "已接收目标", detail: state.goal, level: "info" });
  return { status: "planning" };
}

export async function plan(state: AgentValues, config: GraphConfig): Promise<Partial<AgentValues>> {
  const taskId = requireThread(config);
  const runtime = getRuntime(taskId);
  emit(config, { type: "step", step: "plan", title: "正在拟定方案", level: "info" });
  let lastError = "方案没有通过校验";
  let total = emptyDelta();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await runtime.llm.complete(
      {
        kind: "plan",
        temperature: 0.2,
        messages: [
          { role: "system", content: planSystemPrompt() },
          {
            role: "user",
            content:
              attempt === 0
                ? planUserPrompt(state.goal, runtime.toolbox.catalog)
                : `${planUserPrompt(state.goal, runtime.toolbox.catalog)}\n上一次输出无法解析：${lastError}。请严格按说明重写。`,
          },
        ],
      },
      {
        costSoFarUsd: addCost(state.cost, total).usd,
        onDelta: createProseDelta((text) => emit(config, { type: "token", channel: "plan", text })),
      },
    );
    const delta = costDelta(response.usage, response.costUsd);
    total = addCost(total, delta);
    emit(config, { type: "cost", cost: addCost(state.cost, total), deltaUsd: delta.usd });
    try {
      const { jsonText, prose } = splitProseJson(response.content);
      const raw = JSON.parse(jsonText) as unknown;
      const parsed = CampaignPlanSchema.parse(raw);
      const aligned = alignPlan(parsed, runtime.toolbox.catalog);
      emit(config, {
        type: "step",
        step: "plan_ready",
        title: "方案已生成",
        detail: prose || aligned.summary,
        level: "ok",
      });
      return { plan: aligned, cost: total, status: "awaiting_plan_approval" };
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }
  throw new Error(`方案生成失败：${lastError}`);
}

export function planApproval(state: AgentValues, config: GraphConfig): Partial<AgentValues> {
  const decision = ApprovalDecisionSchema.parse(
    interrupt({
      stage: "plan",
      plan: state.plan,
      products: [],
      copies: [],
      links: [],
      compliance: null,
    }),
  );
  if (decision.stage !== "plan") {
    return { route: "failed", status: "failed", error: "确认阶段不匹配，期望方案确认。" };
  }
  if (decision.action === "reject") {
    return {
      route: "rejected",
      status: "rejected",
      rejectionReason: decision.comment?.trim() || "方案已驳回",
    };
  }
  const runtime = getRuntime(requireThread(config));
  try {
    const plan = decision.action === "edit" ? mergePlan(state.plan, decision.plan, runtime) : state.plan;
    if (!plan) return { route: "failed", status: "failed", error: "没有可执行的方案。" };
    return { route: "execute", plan, status: "executing" };
  } catch (error) {
    return { route: "failed", status: "failed", error: error instanceof Error ? error.message : String(error) };
  }
}

export async function execute(state: AgentValues, config: GraphConfig): Promise<Partial<AgentValues>> {
  const taskId = requireThread(config);
  const runtime = getRuntime(taskId);
  const blocked = guardrailReason({
    toolCalls: state.toolTrace.length,
    costUsd: state.cost.usd,
    consecutiveToolErrors: state.consecutiveToolErrors,
    config: runtime.config,
  });
  if (blocked) {
    emit(config, { type: "step", step: "guardrail", title: "触发保护并停止", detail: blocked, level: "danger" });
    return { route: "failed", status: "failed", error: blocked };
  }
  if (!state.plan) return { route: "failed", status: "failed", error: "没有可执行的方案。" };

  const seeded: AgentValues["messages"] = [];
  if (state.messages.length === 0) {
    emit(config, { type: "step", step: "execute", title: "开始按方案调用工具", level: "info" });
    seeded.push(
      { role: "system", content: executorSystemPrompt() },
      { role: "user", content: executorUserPrompt(state.goal, state.plan) },
    );
  }

  let response;
  try {
    response = await runtime.llm.complete(
      {
        kind: "tools",
        temperature: 0,
        tools: TOOL_DEFINITIONS,
        messages: [...state.messages, ...seeded],
      },
      {
        costSoFarUsd: state.cost.usd,
        onDelta: (text) => emit(config, { type: "token", channel: "log", text }),
      },
    );
  } catch (error) {
    if (error instanceof CostCapError) {
      emit(config, { type: "step", step: "guardrail", title: "达到成本上限", detail: error.message, level: "danger" });
      return { route: "failed", status: "failed", error: error.message, messages: seeded };
    }
    throw error;
  }

  let delta = costDelta(response.usage, response.costUsd);
  const call = response.toolCalls[0];
  if (!call) {
    if (state.products.length > 0 && state.links.length === 0 && state.nudges < 1) {
      emit(config, { type: "cost", cost: addCost(state.cost, delta), deltaUsd: delta.usd });
      return {
        route: "execute",
        nudges: state.nudges + 1,
        cost: delta,
        messages: [
          ...seeded,
          { role: "assistant", content: response.content },
          { role: "user", content: "还没有追踪链接。请调用 build_tracking_link，不要重复已完成的步骤。" },
        ],
      };
    }
    emit(config, { type: "cost", cost: addCost(state.cost, delta), deltaUsd: delta.usd });
    emit(config, { type: "step", step: "tools_done", title: "工具循环结束", detail: response.content, level: "ok" });
    return {
      route: "compliance",
      status: "compliance",
      cost: delta,
      messages: [...seeded, { role: "assistant", content: response.content }],
    };
  }

  if (!isToolName(call.name)) {
    return failTool(seeded, response.content, call.name, "未知工具", delta, state);
  }

  const resolved = normalizeArgs(call.name, call.args, state);
  const signature = stableSignature(call.name, resolved);
  if (isStuckLoop(state.signatures, signature)) {
    const message = `检测到重复工具调用（${call.name}），已停止。`;
    emit(config, { type: "step", step: "guardrail", title: "检测到循环", detail: message, level: "danger" });
    return {
      route: "failed",
      status: "failed",
      error: message,
      cost: delta,
      messages: seeded,
    };
  }

  const callId = `call_${state.toolTrace.length + 1}`;
  emit(config, { type: "tool_call", callId, name: call.name, args: resolved, modelArgs: call.args });
  const outcome = await runWithRetry(() =>
    dispatchTool(
      call.name,
      resolved,
      state,
      taskId,
      addCost(state.cost, delta).usd,
      createProseDelta((text) => emit(config, { type: "token", channel: "copy", text })),
    ),
  );
  emit(config, {
    type: "tool_result",
    callId,
    name: call.name,
    ok: outcome.ok,
    result: outcome.ok ? outcome.result : { error: outcome.error },
  });
  if (outcome.usage) {
    delta = addCost(delta, costDelta(outcome.usage, outcome.costUsd ?? 0));
  }
  emit(config, { type: "cost", cost: addCost(state.cost, delta), deltaUsd: delta.usd });

  const trace: ToolTraceEntry = { callId, name: call.name, args: resolved, ok: outcome.ok, signature };
  const consecutiveToolErrors = outcome.ok ? 0 : state.consecutiveToolErrors + 1;
  const patch: Partial<AgentValues> = {
    route: consecutiveToolErrors >= 3 ? "failed" : "execute",
    status: consecutiveToolErrors >= 3 ? "failed" : "executing",
    error: consecutiveToolErrors >= 3 ? "工具连续失败 3 次，已停止。" : state.error,
    messages: [
      ...seeded,
      {
        role: "assistant",
        content: response.content,
        toolCalls: [{ id: callId, name: call.name, arguments: JSON.stringify(resolved) }],
      },
      {
        role: "tool",
        toolCallId: callId,
        name: call.name,
        content: JSON.stringify(outcome.ok ? outcome.result : { error: outcome.error ?? "工具失败" }),
      },
    ],
    cost: delta,
    toolTrace: [trace],
    signatures: [signature],
    consecutiveToolErrors,
    candidates: outcome.candidates ?? state.candidates,
    products: outcome.products ?? state.products,
    copies: outcome.copies ?? state.copies,
    links: outcome.links ?? state.links,
    ...(outcome.report ? { complianceReports: [outcome.report] } : {}),
  };
  if (outcome.report) {
    emit(config, { type: "compliance", report: outcome.report, pass: state.complianceReports.length + 1 });
  }
  if (consecutiveToolErrors >= 3) {
    emit(config, { type: "step", step: "guardrail", title: "工具连续失败", detail: patch.error ?? "", level: "danger" });
  }
  return patch;
}

export async function compliance(state: AgentValues, config: GraphConfig): Promise<Partial<AgentValues>> {
  const taskId = requireThread(config);
  const runtime = getRuntime(taskId);
  emit(config, { type: "step", step: "compliance", title: "合规复核", level: "info" });
  let links = state.links;
  const extraTrace: ToolTraceEntry[] = [];
  if (!links.length && state.products.length && state.plan) {
    const built = runtime.toolbox.links(
      {},
      { products: state.products, kols: selectedKols(state), taskId },
    );
    const callId = `call_${state.toolTrace.length + extraTrace.length + 1}`;
    emit(config, { type: "tool_call", callId, name: "build_tracking_link", args: { fill: "missing" }, modelArgs: {} });
    emit(config, { type: "tool_result", callId, name: "build_tracking_link", ok: built.ok, result: built.ok ? built.result : { error: built.error } });
    if (built.links) links = built.links;
    extraTrace.push({
      callId,
      name: "build_tracking_link",
      args: { fill: "missing" },
      ok: built.ok,
      signature: stableSignature("build_tracking_link", { fill: "missing", taskId }),
    });
  }
  if (!state.products.length || !state.copies.length) {
    return {
      route: "failed",
      status: "failed",
      error: "执行结束时还没有足够的商品或文案。",
      links,
      toolTrace: extraTrace,
    };
  }
  const report = checkCopies(state.copies);
  emit(config, { type: "compliance", report, pass: state.complianceReports.length + 1 });
  if (!report.ok && state.complianceRewrites < runtime.config.maxComplianceRewrites) {
    return {
      route: "rewrite",
      status: "compliance",
      complianceReports: [report],
      links,
      toolTrace: extraTrace,
    };
  }
  return {
    route: "publish",
    status: "awaiting_publish_approval",
    complianceReports: [report],
    links,
    toolTrace: extraTrace,
  };
}

export async function rewrite(state: AgentValues, config: GraphConfig): Promise<Partial<AgentValues>> {
  const taskId = requireThread(config);
  const runtime = getRuntime(taskId);
  const findings = state.complianceReports.at(-1)?.findings ?? [];
  emit(config, {
    type: "step",
    step: "rewrite",
    title: "按合规意见重写文案",
    detail: findings.map((finding) => finding.term ?? finding.kind).join("、"),
    level: "warn",
  });
  const hints = parseGoalHints(state.goal);
  const outcome = await runtime.toolbox.generateCopy(
    {
      rewrite: true,
      notes: findings.map((finding) => `${finding.kind}:${finding.term ?? ""}`).join("; "),
      productIds: state.products.map((product) => product.id),
      kolIds: state.plan?.kolIds ?? [],
    },
    {
      products: state.products,
      kols: selectedKols(state),
      goal: state.goal,
      riskyWording: hints.riskyWording,
      hideDisclosure: hints.hideDisclosure,
      costSoFarUsd: state.cost.usd,
      onDelta: (text) => emit(config, { type: "token", channel: "copy", text }),
    },
  );
  const callId = `call_${state.toolTrace.length + 1}`;
  emit(config, {
    type: "tool_call",
    callId,
    name: "generate_copy",
    args: { rewrite: true },
    modelArgs: { rewrite: true },
  });
  emit(config, {
    type: "tool_result",
    callId,
    name: "generate_copy",
    ok: outcome.ok,
    result: outcome.ok ? outcome.result : { error: outcome.error },
  });
  const delta = outcome.usage ? costDelta(outcome.usage, outcome.costUsd ?? 0) : emptyDelta();
  if (outcome.usage) emit(config, { type: "cost", cost: addCost(state.cost, delta), deltaUsd: delta.usd });
  if (!outcome.ok || !outcome.copies) {
    return { route: "failed", status: "failed", error: outcome.error ?? "重写文案失败", cost: delta };
  }
  return {
    route: "compliance",
    status: "compliance",
    copies: outcome.copies,
    complianceRewrites: state.complianceRewrites + 1,
    cost: delta,
    toolTrace: [
      {
        callId,
        name: "generate_copy",
        args: { rewrite: true },
        ok: true,
        signature: stableSignature("generate_copy", { rewrite: true, pass: state.complianceRewrites + 1 }),
      },
    ],
  };
}

export function publishApproval(state: AgentValues, config: GraphConfig): Partial<AgentValues> {
  const decision = ApprovalDecisionSchema.parse(
    interrupt({
      stage: "publish",
      plan: state.plan,
      products: state.products,
      copies: state.copies,
      links: state.links,
      compliance: state.complianceReports.at(-1) ?? null,
    }),
  );
  if (decision.action === "reject") {
    return { route: "rejected", status: "rejected", rejectionReason: decision.comment?.trim() || "发布已驳回" };
  }
  if (decision.action === "edit") {
    const runtime = getRuntime(requireThread(config));
    if (state.publishEdits >= runtime.config.maxPublishEdits) {
      return { route: "rejected", status: "rejected", rejectionReason: "发布稿修改次数已达上限。" };
    }
    return {
      route: "recheck",
      status: "compliance",
      publishEdits: state.publishEdits + 1,
      copies: applyCopyEdits(state.copies, decision.copies ?? []),
    };
  }
  return { route: "export", status: "exporting" };
}

export function recheck(state: AgentValues, config: GraphConfig): Partial<AgentValues> {
  const report = checkCopies(state.copies);
  emit(config, { type: "compliance", report, pass: state.complianceReports.length + 1 });
  return { complianceReports: [report], status: "awaiting_publish_approval", route: "publish" };
}

export function exportNode(state: AgentValues, config: GraphConfig): Partial<AgentValues> {
  const taskId = requireThread(config);
  if (!state.plan) return { status: "failed", error: "导出时缺少方案。", route: "failed" };
  const finalReport = state.complianceReports.at(-1) ?? checkCopies(state.copies);
  const artifact = ExportArtifactSchema.parse({
    synthetic: true,
    disclaimer: ARTIFACT_DISCLAIMER,
    taskId,
    goal: state.goal,
    plan: state.plan,
    products: state.products,
    copies: state.copies,
    links: state.links,
    compliance: { final: finalReport, history: state.complianceReports },
    cost: state.cost,
    toolCallCount: state.toolTrace.length,
  });
  emit(config, { type: "artifact", artifact });
  emit(config, { type: "step", step: "export", title: "已生成导出文件", level: "ok" });
  return { artifact, status: "completed", route: "end" };
}

export function rejectedNode(state: AgentValues, config: GraphConfig): Partial<AgentValues> {
  const reason = state.rejectionReason ?? "已驳回";
  emit(config, { type: "step", step: "rejected", title: "已驳回", detail: reason, level: "warn" });
  return { status: "rejected", error: reason };
}

export function failedNode(state: AgentValues, config: GraphConfig): Partial<AgentValues> {
  const reason = state.error ?? "任务失败";
  emit(config, { type: "error", message: reason });
  emit(config, { type: "step", step: "failed", title: "任务已停止", detail: reason, level: "danger" });
  return { status: "failed", error: reason };
}

function createProseDelta(emitText: (text: string) => void): (chunk: string) => void {
  let buffer = "";
  let sent = 0;
  let closed = false;
  return (chunk: string) => {
    if (closed) return;
    buffer += chunk;
    const marker = buffer.indexOf("\n---");
    const prose = marker === -1 ? buffer.slice(0, Math.max(0, buffer.length - 4)) : buffer.slice(0, marker);
    if (prose.length > sent) {
      emitText(prose.slice(sent));
      sent = prose.length;
    }
    if (marker !== -1) closed = true;
  };
}

function emptyDelta(): CostLedger {
  return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, usd: 0, llmCalls: 0 };
}

function catalogOf(runtime: ReturnType<typeof getRuntime>) {
  return { seed: 0, disclaimer: "", products: runtime.toolbox.products, kols: runtime.toolbox.kols };
}

function selectedKols(state: AgentValues) {
  const runtime = getRuntime(state.taskId);
  const ids = new Set(state.plan?.kolIds ?? []);
  return runtime.toolbox.kols.filter((kol) => ids.has(kol.id));
}

function mergePlan(plan: CampaignPlan | null, patch: Partial<CampaignPlan> | undefined, runtime: ReturnType<typeof getRuntime>): CampaignPlan | null {
  if (!plan) return null;
  if (!patch) return plan;
  const merged = CampaignPlanSchema.parse({
    ...plan,
    ...stripEmpty(patch),
  });
  return alignPlan(merged, catalogOf(runtime));
}

function stripEmpty(patch: Partial<CampaignPlan>): Partial<CampaignPlan> {
  const next: Partial<CampaignPlan> = {};
  if (patch.summary?.trim()) next.summary = patch.summary.trim();
  if (patch.category) next.category = patch.category;
  if (patch.productCount) next.productCount = patch.productCount;
  if (patch.kolIds?.length) next.kolIds = patch.kolIds;
  if (patch.platforms?.length) next.platforms = patch.platforms;
  if (patch.rationale?.trim()) next.rationale = patch.rationale.trim();
  if (patch.steps?.length) next.steps = patch.steps;
  return next;
}

function applyCopyEdits(copies: AffiliateCopy[], edits: NonNullable<ApprovalDecision["copies"]>): AffiliateCopy[] {
  return copies.map((copy) => {
    const edit = edits.find((item) => item.id === copy.id);
    if (!edit) return copy;
    return {
      ...copy,
      title: edit.title?.trim() ? edit.title.trim() : copy.title,
      body: edit.body?.trim() ? edit.body.trim() : copy.body,
    };
  });
}

function normalizeArgs(name: string, args: Record<string, unknown>, state: AgentValues): Record<string, unknown> {
  const plan = state.plan;
  if (name === "search_products") {
    return {
      category: typeof args.category === "string" ? args.category : plan?.category,
      keyword: typeof args.keyword === "string" ? args.keyword : "",
      ...(typeof args.minCommission === "number" ? { minCommission: args.minCommission } : {}),
      limit: typeof args.limit === "number" ? args.limit : Math.min(30, (plan?.productCount ?? 8) * 2),
    };
  }
  if (name === "rank_products") {
    const productIds = arrayOfStrings(args.productIds);
    const planLimit = plan?.productCount ?? 8;
    const requested = typeof args.limit === "number" ? args.limit : planLimit;
    return {
      productIds: productIds.length ? productIds : state.candidates.map((product) => product.id),
      limit: Math.min(requested, planLimit),
    };
  }
  if (name === "generate_copy") {
    const productIds = arrayOfStrings(args.productIds);
    const kolIds = arrayOfStrings(args.kolIds);
    return {
      productIds: productIds.length ? productIds : state.products.map((product) => product.id),
      kolIds: kolIds.length ? kolIds : plan?.kolIds ?? [],
      rewrite: Boolean(args.rewrite),
      ...(typeof args.notes === "string" ? { notes: args.notes } : {}),
    };
  }
  if (name === "build_tracking_link") {
    const productIds = arrayOfStrings(args.productIds);
    const kolIds = arrayOfStrings(args.kolIds);
    return {
      productIds: productIds.length ? productIds : state.products.map((product) => product.id),
      kolIds: kolIds.length ? kolIds : plan?.kolIds ?? [],
    };
  }
  return args;
}

function arrayOfStrings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

async function dispatchTool(
  name: AgentValues["toolTrace"][number]["name"],
  args: Record<string, unknown>,
  state: AgentValues,
  taskId: string,
  costSoFarUsd: number,
  onDelta: (text: string) => void,
): Promise<ToolRunResult> {
  const runtime = getRuntime(taskId);
  const hints = parseGoalHints(state.goal);
  if (name === "search_products") return runtime.toolbox.search(args);
  if (name === "rank_products") return runtime.toolbox.rank(args, state.candidates.map((product) => product.id));
  if (name === "generate_copy") {
    return runtime.toolbox.generateCopy(args, {
      products: state.products,
      kols: selectedKols(state),
      goal: state.goal,
      riskyWording: hints.riskyWording,
      hideDisclosure: hints.hideDisclosure,
      costSoFarUsd,
      onDelta,
    });
  }
  if (name === "compliance_check") return runtime.toolbox.compliance(args, state.copies);
  if (name === "build_tracking_link") {
    return runtime.toolbox.links(args, { products: state.products, kols: selectedKols(state), taskId });
  }
  return { ok: false, result: null, error: "未知工具" };
}

async function runWithRetry(fn: () => Promise<ToolRunResult>): Promise<ToolRunResult> {
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      last = error;
    }
  }
  return { ok: false, result: null, error: last instanceof Error ? last.message : String(last) };
}

function failTool(
  seeded: AgentValues["messages"],
  content: string,
  name: string,
  error: string,
  delta: CostLedger,
  state: AgentValues,
): Partial<AgentValues> {
  const consecutiveToolErrors = state.consecutiveToolErrors + 1;
  return {
    route: consecutiveToolErrors >= 3 ? "failed" : "execute",
    status: consecutiveToolErrors >= 3 ? "failed" : "executing",
    error: consecutiveToolErrors >= 3 ? "工具连续失败 3 次，已停止。" : error,
    messages: [
      ...seeded,
      { role: "assistant", content },
      { role: "tool", toolCallId: `bad_${state.toolTrace.length + 1}`, name, content: JSON.stringify({ error }) },
    ],
    cost: delta,
    consecutiveToolErrors,
  };
}
