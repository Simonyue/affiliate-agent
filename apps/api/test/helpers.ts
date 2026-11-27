import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import type { ApprovalDecision, Catalog } from "@affiliate/shared";
import { createAppContext, type AppContext } from "../src/app-context";
import type { ConfigOverrides } from "../src/config";
import type { LlmProvider } from "../src/llm/types";
import type { TaskRecord } from "../src/db/database";

export async function tempContext(
  overrides: ConfigOverrides = {},
  providerFactory?: (catalog: Catalog) => LlmProvider,
): Promise<{
  ctx: AppContext;
  cleanup: () => Promise<void>;
}> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "affiliate-agent-"));
  const ctx = await createAppContext(
    {
      provider: "mock",
      sqlitePath: path.join(dir, "app.sqlite"),
      checkpointPath: path.join(dir, "checkpoints.sqlite"),
      mockStepDelayMs: 0,
      checkpointUrl: "",
      ...overrides,
    },
    providerFactory,
  );
  return {
    ctx,
    cleanup: async () => {
      await ctx.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

export async function runGoal(
  ctx: AppContext,
  goal: string,
  policy: (task: TaskRecord) => ApprovalDecision | "stop" = (task) => {
    if (task.status === "awaiting_plan_approval") return { stage: "plan", action: "approve" };
    if (task.status === "awaiting_publish_approval") return { stage: "publish", action: "approve" };
    return "stop";
  },
): Promise<TaskRecord> {
  const id = ctx.runner.start(goal);
  for (let round = 0; round < 8; round += 1) {
    await ctx.runner.waitUntilSettled(id);
    const task = ctx.db.getTask(id);
    if (!task) throw new Error("task disappeared");
    if (task.status === "completed" || task.status === "failed" || task.status === "rejected") return task;
    const decision = policy(task);
    if (decision === "stop") return task;
    ctx.runner.approve(id, decision);
  }
  throw new Error("task did not settle");
}
