import { Annotation } from "@langchain/langgraph";
import {
  EMPTY_COST,
  type AffiliateCopy,
  type CampaignPlan,
  type ComplianceReport,
  type CostLedger,
  type ExportArtifact,
  type Product,
  type RankedProduct,
  type TaskStatus,
  type TrackingLink,
} from "@affiliate/shared";
import type { ChatMessage } from "../llm/types";

export type ToolTraceEntry = {
  callId: string;
  name: string;
  args: unknown;
  ok: boolean;
  signature: string;
};

function replace<T>(fallback: () => T): { reducer: (left: T, right: T) => T; default: () => T } {
  return { reducer: (_left, right) => right, default: fallback };
}

export const AgentAnnotation = Annotation.Root({
  taskId: Annotation<string>(replace<string>(() => "")),
  goal: Annotation<string>(replace<string>(() => "")),
  plan: Annotation<CampaignPlan | null>(replace<CampaignPlan | null>(() => null)),
  messages: Annotation<ChatMessage[]>({
    reducer: (left, right) => left.concat(right),
    default: () => [],
  }),
  toolTrace: Annotation<ToolTraceEntry[]>({
    reducer: (left, right) => left.concat(right),
    default: () => [],
  }),
  signatures: Annotation<string[]>({
    reducer: (left, right) => left.concat(right).slice(-40),
    default: () => [],
  }),
  candidates: Annotation<Product[]>(replace<Product[]>(() => [])),
  products: Annotation<RankedProduct[]>(replace<RankedProduct[]>(() => [])),
  copies: Annotation<AffiliateCopy[]>(replace<AffiliateCopy[]>(() => [])),
  links: Annotation<TrackingLink[]>(replace<TrackingLink[]>(() => [])),
  complianceReports: Annotation<ComplianceReport[]>({
    reducer: (left, right) => left.concat(right),
    default: () => [],
  }),
  complianceRewrites: Annotation<number>(replace<number>(() => 0)),
  publishEdits: Annotation<number>(replace<number>(() => 0)),
  nudges: Annotation<number>(replace<number>(() => 0)),
  consecutiveToolErrors: Annotation<number>(replace<number>(() => 0)),
  cost: Annotation<CostLedger>({
    reducer: (left, right) => ({
      inputTokens: left.inputTokens + right.inputTokens,
      outputTokens: left.outputTokens + right.outputTokens,
      cacheReadTokens: left.cacheReadTokens + right.cacheReadTokens,
      usd: Math.round((left.usd + right.usd) * 1_000_000) / 1_000_000,
      llmCalls: left.llmCalls + right.llmCalls,
    }),
    default: () => ({ ...EMPTY_COST }),
  }),
  status: Annotation<TaskStatus>(replace<TaskStatus>(() => "created")),
  route: Annotation<string>(replace<string>(() => "")),
  error: Annotation<string | null>(replace<string | null>(() => null)),
  rejectionReason: Annotation<string | null>(replace<string | null>(() => null)),
  artifact: Annotation<ExportArtifact | null>(replace<ExportArtifact | null>(() => null)),
});

export type AgentValues = typeof AgentAnnotation.State;
