import type { AppConfig } from "../config";
import type { EventLog } from "../events/event-log";
import type { LlmGateway } from "../llm/gateway";
import type { Toolbox } from "../tools/toolbox";

export type Runtime = {
  llm: LlmGateway;
  toolbox: Toolbox;
  events: EventLog;
  config: AppConfig;
};

const registry = new Map<string, Runtime>();

export function bindRuntime(taskId: string, runtime: Runtime): void {
  registry.set(taskId, runtime);
}

export function getRuntime(taskId: string): Runtime {
  const runtime = registry.get(taskId);
  if (!runtime) throw new Error(`No runtime bound for task ${taskId}`);
  return runtime;
}

export function clearRuntime(taskId: string): void {
  registry.delete(taskId);
}
