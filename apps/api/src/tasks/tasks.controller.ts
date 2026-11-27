import { artifactToCsv, ApprovalDecisionSchema, CreateTaskSchema, STATUS_LABELS } from "@affiliate/shared";
import { Controller, Get, Inject, Param, Post, Query, Req, Res, Body, HttpException } from "@nestjs/common";
import type { Request, Response } from "express";
import { APP_CONTEXT, type AppContext } from "../app-token";
import { AgentError } from "../agent/runner";

@Controller()
export class TasksController {
  constructor(@Inject(APP_CONTEXT) private readonly ctx: AppContext) {}

  @Get("catalog")
  catalog() {
    return {
      synthetic: true,
      disclaimer: this.ctx.catalog.disclaimer,
      products: this.ctx.catalog.products,
      kols: this.ctx.catalog.kols,
    };
  }

  @Get("health")
  health() {
    const counts = this.ctx.db.counts();
    return {
      ok: true,
      provider: this.ctx.config.provider,
      model: this.ctx.config.provider === "deepseek" ? this.ctx.config.deepseekModel : "mock",
      checkpoint: this.ctx.config.checkpointUrl ? "postgres" : "sqlite",
      catalog: counts,
      synthetic: true,
    };
  }

  @Get("tasks")
  list() {
    return this.ctx.db.listTasks().map((task) => ({
      id: task.id,
      goal: task.goal,
      status: task.status,
      statusLabel: STATUS_LABELS[task.status],
      summary: task.plan?.summary ?? null,
      cost: task.cost,
      error: task.error,
      createdAt: task.createdAt,
      updatedAt: task.updatedAt,
    }));
  }

  @Post("tasks")
  create(@Body() body: unknown) {
    const parsed = CreateTaskSchema.safeParse(body);
    if (!parsed.success) throw new HttpException(parsed.error.issues[0]?.message ?? "目标不合法", 400);
    const taskId = this.ctx.runner.start(parsed.data.goal);
    return { taskId };
  }

  @Get("tasks/:id")
  detail(@Param("id") id: string) {
    const task = this.ctx.db.getTask(id);
    if (!task) throw new HttpException("任务不存在", 404);
    return { task, events: this.ctx.events.list(id) };
  }

  @Post("tasks/:id/approval")
  approve(@Param("id") id: string, @Body() body: unknown) {
    const parsed = ApprovalDecisionSchema.safeParse(body);
    if (!parsed.success) throw new HttpException(parsed.error.issues[0]?.message ?? "确认内容不合法", 400);
    try {
      this.ctx.runner.approve(id, parsed.data);
    } catch (error) {
      throw toHttp(error);
    }
    return { ok: true };
  }

  @Post("tasks/:id/resume")
  resume(@Param("id") id: string) {
    try {
      this.ctx.runner.resume(id);
    } catch (error) {
      throw toHttp(error);
    }
    return { ok: true };
  }

  @Get("tasks/:id/export.json")
  exportJson(@Param("id") id: string, @Res() res: Response) {
    const task = this.requireArtifact(id);
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${id}.json"`);
    res.send(JSON.stringify(task.artifact, null, 2));
  }

  @Get("tasks/:id/export.csv")
  exportCsv(@Param("id") id: string, @Res() res: Response) {
    const task = this.requireArtifact(id);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${id}.csv"`);
    res.send(artifactToCsv(task.artifact!));
  }

  @Get("tasks/:id/stream")
  stream(@Param("id") id: string, @Query("after") afterRaw: string | undefined, @Req() req: Request, @Res() res: Response) {
    const task = this.ctx.db.getTask(id);
    if (!task) throw new HttpException("任务不存在", 404);
    const header = req.header("last-event-id");
    const after = Number(afterRaw ?? header ?? 0);
    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();
    let last = Number.isFinite(after) ? after : 0;
    const write = (event: { seq: number }) => {
      if (event.seq <= last) return;
      last = event.seq;
      res.write(`id: ${event.seq}\n`);
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    };
    for (const event of this.ctx.events.list(id, last)) write(event);
    const unsubscribe = this.ctx.events.subscribe(id, write);
    const heartbeat = setInterval(() => res.write(`: ping\n\n`), 15_000);
    const close = () => {
      clearInterval(heartbeat);
      unsubscribe();
      res.end();
    };
    req.on("close", close);
  }

  private requireArtifact(id: string) {
    const task = this.ctx.db.getTask(id);
    if (!task) throw new HttpException("任务不存在", 404);
    if (!task.artifact) throw new HttpException("还没有可导出的结果", 409);
    return task;
  }
}

function toHttp(error: unknown): HttpException {
  if (error instanceof AgentError) return new HttpException(error.message, error.statusCode);
  if (error instanceof HttpException) return error;
  return new HttpException(error instanceof Error ? error.message : "请求失败", 500);
}
