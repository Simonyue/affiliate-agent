import type {
  ApprovalDecision,
  CampaignPlan,
  Catalog,
  CostLedger,
  ExportArtifact,
  Kol,
  StoredEvent,
  TaskStatus,
} from "@affiliate/shared";

export type TaskRecord = {
  id: string;
  goal: string;
  status: TaskStatus;
  plan: CampaignPlan | null;
  artifact: ExportArtifact | null;
  cost: CostLedger;
  error: string | null;
  createdAt: number;
  updatedAt: number;
};

export type TaskSummary = {
  id: string;
  goal: string;
  status: TaskStatus;
  statusLabel: string;
  summary: string | null;
  cost: CostLedger;
  error: string | null;
  createdAt: number;
  updatedAt: number;
};

export type Health = {
  ok: boolean;
  provider: string;
  model: string;
  checkpoint: string;
  catalog: { products: number; kols: number };
  synthetic: boolean;
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!response.ok) {
    const text = await response.text();
    let message = text || `请求失败（${response.status}）`;
    try {
      const parsed = JSON.parse(text) as { message?: string | string[] };
      if (Array.isArray(parsed.message)) message = parsed.message.join("；");
      else if (parsed.message) message = parsed.message;
    } catch {
      // The body was plain text.
    }
    throw new Error(message);
  }
  return response.json() as Promise<T>;
}

export const api = {
  health: () => request<Health>("/api/health"),
  catalog: () => request<Catalog>("/api/catalog"),
  tasks: () => request<TaskSummary[]>("/api/tasks"),
  task: (id: string) => request<{ task: TaskRecord; events: StoredEvent[] }>(`/api/tasks/${id}`),
  createTask: (goal: string) => request<{ taskId: string }>("/api/tasks", { method: "POST", body: JSON.stringify({ goal }) }),
  approve: (id: string, decision: ApprovalDecision) =>
    request<{ ok: boolean }>(`/api/tasks/${id}/approval`, { method: "POST", body: JSON.stringify(decision) }),
  resume: (id: string) => request<{ ok: boolean }>(`/api/tasks/${id}/resume`, { method: "POST" }),
};

export type { Kol, StoredEvent };
