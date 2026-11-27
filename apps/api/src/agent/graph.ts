import { END, START, StateGraph } from "@langchain/langgraph";
import {
  compliance,
  execute,
  exportNode,
  failedNode,
  intake,
  plan,
  planApproval,
  publishApproval,
  recheck,
  rejectedNode,
  rewrite,
} from "./nodes";
import { AgentAnnotation, type AgentValues } from "./state";

export type AgentGraph = {
  invoke(input: unknown, config: { configurable: { thread_id: string } }): Promise<unknown>;
  getState(config: { configurable: { thread_id: string } }): Promise<{
    values: AgentValues;
    next: string[];
    tasks?: { interrupts?: { value?: unknown }[] }[];
  }>;
};

type Checkpointer = object;

type Builder = {
  addNode: (name: string, fn: unknown) => Builder;
  addEdge: (from: string, to: string) => Builder;
  addConditionalEdges: (
    from: string,
    route: (state: AgentValues) => string,
    mapping: Record<string, string>,
  ) => Builder;
  compile: (options: { checkpointer: Checkpointer }) => AgentGraph;
};

export function compileAgentGraph(checkpointer: Checkpointer): AgentGraph {
  // LangGraph's builder generics are wider than this graph's node set.
  // Node functions stay typed; the assembly site is cast.
  const builder = new StateGraph(AgentAnnotation) as unknown as Builder;
  builder
    .addNode("intake", intake)
    .addNode("draft_plan", plan)
    .addNode("plan_approval", planApproval)
    .addNode("execute", execute)
    .addNode("compliance", compliance)
    .addNode("rewrite", rewrite)
    .addNode("publish_approval", publishApproval)
    .addNode("recheck", recheck)
    .addNode("export", exportNode)
    .addNode("rejected", rejectedNode)
    .addNode("failed", failedNode)
    .addEdge(START, "intake")
    .addEdge("intake", "draft_plan")
    .addEdge("draft_plan", "plan_approval")
    .addConditionalEdges("plan_approval", (state) => state.route, {
      execute: "execute",
      rejected: "rejected",
      failed: "failed",
    })
    .addConditionalEdges("execute", (state) => state.route, {
      execute: "execute",
      compliance: "compliance",
      failed: "failed",
    })
    .addConditionalEdges("compliance", (state) => state.route, {
      rewrite: "rewrite",
      publish: "publish_approval",
      failed: "failed",
    })
    .addEdge("rewrite", "compliance")
    .addConditionalEdges("publish_approval", (state) => state.route, {
      export: "export",
      recheck: "recheck",
      rejected: "rejected",
    })
    .addEdge("recheck", "publish_approval")
    .addEdge("export", END)
    .addEdge("rejected", END)
    .addEdge("failed", END);
  return builder.compile({ checkpointer });
}
