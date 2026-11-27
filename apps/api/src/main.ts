import "reflect-metadata";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NestFactory } from "@nestjs/core";
import { Module } from "@nestjs/common";
import { createAppContext } from "./app-context";
import { APP_CONTEXT } from "./app-token";
import { TasksController } from "./tasks/tasks.controller";

loadEnvFile();

async function bootstrap() {
  const ctx = await createAppContext();
  const app = await NestFactory.create(appModule(ctx), { cors: true });
  app.setGlobalPrefix("api");
  app.enableCors({ origin: true });
  await ctx.runner.reconcile();
  await app.listen(ctx.config.port, "0.0.0.0");
  console.log(
    `[affiliate-agent] api http://127.0.0.1:${ctx.config.port} provider=${ctx.config.provider} checkpoint=${ctx.config.checkpointUrl ? "postgres" : "sqlite"}`,
  );
}

function appModule(ctx: Awaited<ReturnType<typeof createAppContext>>) {
  @Module({
    controllers: [TasksController],
    providers: [{ provide: APP_CONTEXT, useValue: ctx }],
  })
  class AppModule {}
  return AppModule;
}

bootstrap().catch((error) => {
  console.error("[affiliate-agent] failed to start", error);
  process.exit(1);
});

function loadEnvFile(): void {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [path.resolve(process.cwd(), ".env"), path.resolve(here, "../../../.env")];
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      const value = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, "");
      if (process.env[key] == null || process.env[key] === "") process.env[key] = value;
    }
    return;
  }
}
