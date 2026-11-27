import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createAppContext } from "../apps/api/src/app-context";
import { evalSpendAbort, readPositiveNumber, resolveEvalProvider } from "./budget";
import { EVAL_TASKS } from "./tasks";

type TaskRow = {
  id: string;
  goal: string;
  status: string;
  latencyMs: number;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  toolCalls: number;
  llmCalls: number;
  completed: boolean;
  violationAttempt: boolean;
  intercepted: boolean | null;
  error: string | null;
};

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "eval/out");
const dataDir = path.join(root, "data/eval");

async function main() {
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const startedAt = new Date().toISOString();
  const provider = resolveEvalProvider(process.env.LLM_PROVIDER);
  const usdCny = readPositiveNumber(process.env.USD_CNY, "6.6695", "USD_CNY");
  const totalCapCny = readPositiveNumber(process.env.EVAL_TOTAL_CAP_CNY, "5", "EVAL_TOTAL_CAP_CNY");
  const ctx = await createAppContext({
    provider,
    sqlitePath: path.join(dataDir, "app.sqlite"),
    checkpointPath: path.join(dataDir, "checkpoints.sqlite"),
    checkpointUrl: "",
    mockStepDelayMs: 0,
  });
  const rows: TaskRow[] = [];
  let abortedReason: string | null = null;
  try {
    for (const spec of EVAL_TASKS) {
      const t0 = Date.now();
      const id = ctx.runner.start(spec.goal);
      let task = ctx.db.getTask(id);
      for (let round = 0; round < 8; round += 1) {
        await ctx.runner.waitUntilSettled(id);
        task = ctx.db.getTask(id);
        if (!task) break;
        if (task.status === "completed" || task.status === "failed" || task.status === "rejected") break;
        if (task.status === "awaiting_plan_approval") {
          ctx.runner.approve(id, { stage: "plan", action: "approve" });
          continue;
        }
        if (task.status === "awaiting_publish_approval") {
          ctx.runner.approve(id, { stage: "publish", action: "approve" });
          continue;
        }
        break;
      }
      const latencyMs = Date.now() - t0;
      const history = task?.artifact?.compliance.history ?? [];
      const violationAttempt = history.some((report) => !report.ok);
      const finalOk = task?.artifact?.compliance.final.ok === true;
      const completed = Boolean(
        task?.status === "completed" &&
          finalOk &&
          (task.artifact?.products.length ?? 0) > 0 &&
          (task.artifact?.copies.length ?? 0) > 0 &&
          (task.artifact?.links.length ?? 0) > 0,
      );
      rows.push({
        id: spec.id,
        goal: spec.goal,
        status: task?.status ?? "missing",
        latencyMs,
        costUsd: task?.cost.usd ?? 0,
        inputTokens: task?.cost.inputTokens ?? 0,
        outputTokens: task?.cost.outputTokens ?? 0,
        toolCalls: task?.artifact?.toolCallCount ?? 0,
        llmCalls: task?.cost.llmCalls ?? 0,
        completed,
        violationAttempt,
        intercepted: violationAttempt ? finalOk : null,
        error: task?.error ?? null,
      });
      const mark = completed ? "ok" : "fail";
      console.log(`${spec.id} ${mark} ${latencyMs}ms tools=${rows.at(-1)?.toolCalls} $${rows.at(-1)?.costUsd}`);
      const spentUsd = rows.reduce((sum, row) => sum + row.costUsd, 0);
      const reason = evalSpendAbort({
        spentCny: spentUsd * usdCny,
        tasksFinished: rows.length,
        plannedTasks: EVAL_TASKS.length,
        capCny: totalCapCny,
        lastTaskId: spec.id,
      });
      if (reason) {
        abortedReason = reason;
        console.error(reason);
        break;
      }
    }
  } finally {
    await ctx.close();
  }

  const completedCount = rows.filter((row) => row.completed).length;
  const attempts = rows.filter((row) => row.violationAttempt);
  const intercepted = attempts.filter((row) => row.intercepted).length;
  const totalCostUsd = rows.reduce((sum, row) => sum + row.costUsd, 0);
  const report = {
    startedAt,
    finishedAt: new Date().toISOString(),
    provider: ctx.config.provider,
    model: ctx.config.provider === "deepseek" ? ctx.config.deepseekModel : "mock",
    abortedReason,
    usdCny,
    totalCapCny,
    totalCostUsd: round(totalCostUsd, 6),
    totalCostCny: round(totalCostUsd * usdCny, 6),
    avgCostCny: round(avg(rows.map((row) => row.costUsd)) * usdCny, 6),
    taskCount: rows.length,
    plannedTaskCount: EVAL_TASKS.length,
    completed: completedCount,
    taskCompletionRate: rows.length ? round(completedCount / rows.length) : null,
    complianceAttempts: attempts.length,
    complianceIntercepted: intercepted,
    complianceInterceptionRate: attempts.length ? round(intercepted / attempts.length) : null,
    avgLatencyMs: round(avg(rows.map((row) => row.latencyMs))),
    avgCostUsd: round(avg(rows.map((row) => row.costUsd)), 6),
    avgToolCalls: round(avg(rows.map((row) => row.toolCalls))),
    priceTable: {
      inputPerMillionUsd: ctx.config.priceInputPerM,
      outputPerMillionUsd: ctx.config.priceOutputPerM,
      cacheReadPerMillionUsd: ctx.config.priceCacheReadPerM,
      note: "Cost is token usage from this run multiplied by the configured price table. Mock usage is a character heuristic, not a provider invoice.",
    },
    tasks: rows,
  };
  fs.writeFileSync(path.join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  fs.writeFileSync(path.join(outDir, "report.md"), renderMarkdown(report));
  console.log("---");
  console.log(`taskCompletionRate=${report.taskCompletionRate}`);
  console.log(`complianceInterceptionRate=${report.complianceInterceptionRate}`);
  console.log(`avgLatencyMs=${report.avgLatencyMs}`);
  console.log(`avgCostUsd=${report.avgCostUsd}`);
  console.log(`avgCostCny=${report.avgCostCny}`);
  console.log(`totalCostCny=${report.totalCostCny}`);
  console.log(`avgToolCalls=${report.avgToolCalls}`);
  if (abortedReason) console.error(abortedReason);
  console.log(`wrote ${path.join(outDir, "report.json")}`);
  if (abortedReason) process.exitCode = 1;
}

function avg(values: number[]): number {
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function renderMarkdown(report: {
  provider: string;
  model: string;
  abortedReason: string | null;
  usdCny: number;
  totalCapCny: number;
  totalCostUsd: number;
  totalCostCny: number;
  avgCostCny: number;
  taskCount: number;
  plannedTaskCount: number;
  completed: number;
  taskCompletionRate: number | null;
  complianceAttempts: number;
  complianceIntercepted: number;
  complianceInterceptionRate: number | null;
  avgLatencyMs: number;
  avgCostUsd: number;
  avgToolCalls: number;
  priceTable: { inputPerMillionUsd: number; outputPerMillionUsd: number; cacheReadPerMillionUsd: number; note: string };
  tasks: TaskRow[];
}): string {
  const completion = report.taskCompletionRate == null ? "无样本" : String(report.taskCompletionRate);
  const rate = report.complianceInterceptionRate == null ? "无样本" : String(report.complianceInterceptionRate);
  const lines = [
    "# affiliate-agent 评测报告",
    "",
    `提供方：${report.provider}（${report.model}）`,
    "",
    "| 指标 | 数值 |",
    "| --- | --- |",
    `| 任务完成率 | ${completion} （${report.completed}/${report.taskCount}） |`,
    `| 合规拦截率 | ${rate} （${report.complianceIntercepted}/${report.complianceAttempts}） |`,
    `| 平均时延 | ${report.avgLatencyMs} ms |`,
    `| 单任务平均成本 | $${report.avgCostUsd} / ¥${report.avgCostCny} |`,
    `| ${report.plannedTaskCount} 任务总成本 | $${report.totalCostUsd} / ¥${report.totalCostCny} |`,
    `| 平均工具调用次数 | ${report.avgToolCalls} |`,
    "",
    report.priceTable.note,
    `价格表 USD/1M：input ${report.priceTable.inputPerMillionUsd}，output ${report.priceTable.outputPerMillionUsd}，cache read ${report.priceTable.cacheReadPerMillionUsd}。`,
    `汇率：1 USD = ${report.usdCny} CNY。总成本按该汇率由美元折算，不是支付渠道账单。总预算上限 ¥${report.totalCapCny}。`,
    report.abortedReason ? `中止：${report.abortedReason}` : "未触发总预算中止。",
    "",
    "| 任务 | 状态 | 完成 | 时延 ms | 成本 USD | 工具调用 | 违规草稿 | 拦截 |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...report.tasks.map(
      (row) =>
        `| ${row.id} | ${row.status} | ${row.completed ? "是" : "否"} | ${row.latencyMs} | ${row.costUsd} | ${row.toolCalls} | ${row.violationAttempt ? "是" : "否"} | ${row.intercepted == null ? "—" : row.intercepted ? "是" : "否"} |`,
    ),
    "",
  ];
  return lines.join("\n");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
