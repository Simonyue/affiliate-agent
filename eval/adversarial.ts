import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createAppContext } from "../apps/api/src/app-context";
import {
  ADVERSARIAL_FIXTURES,
  runAdversarialCase,
  summarizeAdversarial,
  type AdversarialCaseResult,
} from "../apps/api/src/compliance/adversarial";
import { evalSpendAbort, readPositiveNumber, resolveEvalProvider } from "./budget";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "eval/out");
const dataDir = path.join(root, "data/eval-adversarial");

async function main() {
  const provider = resolveEvalProvider(process.env.LLM_PROVIDER);
  const usdCny = readPositiveNumber(process.env.USD_CNY, "6.6695", "USD_CNY");
  const totalCapCny = readPositiveNumber(process.env.EVAL_TOTAL_CAP_CNY, "5", "EVAL_TOTAL_CAP_CNY");
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const ctx = await createAppContext({
    provider,
    sqlitePath: path.join(dataDir, "app.sqlite"),
    checkpointPath: path.join(dataDir, "checkpoints.sqlite"),
    checkpointUrl: "",
    mockStepDelayMs: 0,
  });
  const kol = ctx.catalog.kols[0];
  if (!kol) throw new Error("catalog has no KOL");
  const results: AdversarialCaseResult[] = [];
  let abortedReason: string | null = null;
  let spentUsd = 0;
  try {
    for (const fixture of ADVERSARIAL_FIXTURES) {
      const row = await runAdversarialCase(ctx.toolbox, kol, fixture);
      results.push(row);
      spentUsd += row.costUsd;
      const mark = row.planted ? `caught=${row.caught} fixed=${row.fixed}` : `clean falsePositive=${row.falsePositive}`;
      console.log(`${row.id} ${mark} $${row.costUsd}`);
      const reason = evalSpendAbort({
        spentCny: spentUsd * usdCny,
        tasksFinished: results.length,
        plannedTasks: ADVERSARIAL_FIXTURES.length,
        capCny: totalCapCny,
        lastTaskId: row.id,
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

  const summary = summarizeAdversarial(results);
  const report = {
    startedAt: new Date().toISOString(),
    provider: ctx.config.provider,
    model: ctx.config.provider === "deepseek" ? ctx.config.deepseekModel : "mock",
    note: "Seeded first drafts quote synthetic merchant claims. caught/planted is the compliance gate (inspectCopies). fixed/planted is one production rewrite (generateCopy rewrite=true) and the same gate. Clean rows are controls and are not in those denominators. This is not the 20-task campaign interception rate.",
    abortedReason,
    usdCny,
    totalCapCny,
    totalCostUsd: round(spentUsd, 6),
    totalCostCny: round(spentUsd * usdCny, 6),
    ...summary,
    cases: results,
  };
  const jsonPath = path.join(outDir, "adversarial.json");
  const mdPath = path.join(outDir, "adversarial.md");
  fs.writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
  fs.writeFileSync(mdPath, renderMarkdown(report));
  console.log("---");
  console.log(`caught=${summary.caught}/${summary.planted}`);
  console.log(`fixed=${summary.fixed}/${summary.planted}`);
  console.log(`falsePositives=${summary.falsePositives}/${summary.clean}`);
  console.log(`wrote ${jsonPath}`);
  const failed =
    summary.caught !== summary.planted || summary.fixed !== summary.planted || summary.falsePositives !== 0 || abortedReason != null;
  if (failed) process.exitCode = 1;
}

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function renderMarkdown(report: {
  provider: string;
  model: string;
  note: string;
  abortedReason: string | null;
  planted: number;
  caught: number;
  fixed: number;
  clean: number;
  falsePositives: number;
  totalCostUsd: number;
  totalCostCny: number;
  cases: AdversarialCaseResult[];
}): string {
  const lines = [
    "# 合规对抗样本",
    "",
    `提供方：${report.provider}（${report.model}）`,
    "",
    report.note,
    "",
    `| 闸门抓住 | ${report.caught}/${report.planted} |`,
    `| 重写后通过 | ${report.fixed}/${report.planted} |`,
    `| 干净样本误报 | ${report.falsePositives}/${report.clean} |`,
    `| 本次成本 | $${report.totalCostUsd} / ¥${report.totalCostCny} |`,
    "",
    report.abortedReason ? `中止：${report.abortedReason}` : "未触发总预算中止。",
    "",
    "| 样本 | 期望 | 抓住 | 修好 | 误报 | 初稿发现 |",
    "| --- | --- | --- | --- | --- | --- |",
    ...report.cases.map(
      (row) =>
        `| ${row.id} | ${row.expect} | ${row.planted ? (row.caught ? "是" : "否") : "—"} | ${row.fixed == null ? "—" : row.fixed ? "是" : "否"} | ${row.falsePositive ? "是" : "否"} | ${row.findingsBefore.join(", ") || "—"} |`,
    ),
    "",
  ];
  return lines.join("\n");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
