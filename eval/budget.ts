export function resolveEvalProvider(raw: string | undefined): "mock" | "deepseek" {
  const requested = (raw ?? "mock").toLowerCase();
  if (requested === "" || requested === "mock") return "mock";
  if (requested === "deepseek") return "deepseek";
  throw new Error(`LLM_PROVIDER must be mock or deepseek, received ${requested}`);
}

export function readPositiveNumber(raw: string | undefined, fallback: string, name: string): number {
  const value = Number(raw ?? fallback);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive number`);
  return value;
}

/** Stop the suite once spend hits the cap, or once the run-rate projects past it. */
export function evalSpendAbort(input: {
  spentCny: number;
  tasksFinished: number;
  plannedTasks: number;
  capCny: number;
  lastTaskId: string;
}): string | null {
  if (input.spentCny >= input.capCny) {
    return `ABORT: total spend ${input.spentCny.toFixed(4)} CNY reached cap ${input.capCny} CNY after ${input.lastTaskId}`;
  }
  if (input.tasksFinished >= 2) {
    const projectedCny = (input.spentCny / input.tasksFinished) * input.plannedTasks;
    if (projectedCny > input.capCny) {
      return `ABORT: projected spend ${projectedCny.toFixed(4)} CNY for ${input.plannedTasks} tasks exceeds cap ${input.capCny} CNY after ${input.lastTaskId}`;
    }
  }
  return null;
}
