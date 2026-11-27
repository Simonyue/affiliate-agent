import { z } from "zod";

export const CATEGORIES = [
  "美妆",
  "护肤",
  "个护",
  "母婴",
  "食品",
  "家居",
  "数码",
  "运动",
] as const;

export const CategorySchema = z.enum(CATEGORIES);
export type Category = z.infer<typeof CategorySchema>;

export const PLATFORMS = ["小红书", "抖音", "哔哩哔哩", "微博"] as const;
export const PlatformSchema = z.enum(PLATFORMS);

export const TaskStatusSchema = z.enum([
  "created",
  "planning",
  "awaiting_plan_approval",
  "executing",
  "compliance",
  "awaiting_publish_approval",
  "exporting",
  "completed",
  "rejected",
  "failed",
]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const ProductSchema = z.object({
  id: z.string(),
  brand: z.string(),
  name: z.string(),
  category: CategorySchema,
  priceCny: z.number().positive(),
  commissionRate: z.number().min(0).max(1),
  estConversion: z.number().min(0).max(1),
  tags: z.array(z.string()),
  marketplace: z.literal("澄光集市"),
  synthetic: z.literal(true),
});
export type Product = z.infer<typeof ProductSchema>;

export const KolSchema = z.object({
  id: z.string(),
  name: z.string(),
  platform: PlatformSchema,
  categories: z.array(CategorySchema).min(1),
  tone: z.string(),
  audience: z.string(),
  focus: z.string(),
  opening: z.string(),
  followerBand: z.string(),
  synthetic: z.literal(true),
});
export type Kol = z.infer<typeof KolSchema>;

export const RankedProductSchema = ProductSchema.extend({
  score: z.number(),
  rank: z.number().int().positive(),
});
export type RankedProduct = z.infer<typeof RankedProductSchema>;

export const CampaignPlanSchema = z.object({
  summary: z.string().min(1).max(400),
  category: CategorySchema,
  productCount: z.number().int().min(1).max(12),
  kolIds: z.array(z.string()).min(1).max(4),
  platforms: z.array(PlatformSchema).min(1),
  rationale: z.string().min(1).max(800),
  steps: z.array(z.string()).min(1).max(8),
});
export type CampaignPlan = z.infer<typeof CampaignPlanSchema>;

export const AffiliateCopySchema = z.object({
  id: z.string(),
  kolId: z.string(),
  kolName: z.string(),
  platform: PlatformSchema,
  title: z.string(),
  body: z.string(),
  productIds: z.array(z.string()),
});
export type AffiliateCopy = z.infer<typeof AffiliateCopySchema>;

export const TrackingLinkSchema = z.object({
  productId: z.string(),
  productName: z.string(),
  kolId: z.string(),
  kolName: z.string(),
  subId: z.string(),
  url: z.string().url(),
});
export type TrackingLink = z.infer<typeof TrackingLinkSchema>;

export const ComplianceFindingSchema = z.object({
  copyId: z.string(),
  kind: z.enum(["absolute_term", "missing_disclosure"]),
  term: z.string().optional(),
  excerpt: z.string(),
  basis: z.string(),
});
export type ComplianceFinding = z.infer<typeof ComplianceFindingSchema>;

export const ComplianceReportSchema = z.object({
  ok: z.boolean(),
  findings: z.array(ComplianceFindingSchema),
  checkedAt: z.string(),
});
export type ComplianceReport = z.infer<typeof ComplianceReportSchema>;

export const CostLedgerSchema = z.object({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  cacheReadTokens: z.number().int().nonnegative(),
  usd: z.number().nonnegative(),
  llmCalls: z.number().int().nonnegative(),
});
export type CostLedger = z.infer<typeof CostLedgerSchema>;

export const EMPTY_COST: CostLedger = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  usd: 0,
  llmCalls: 0,
};

export const ApprovalDecisionSchema = z.object({
  stage: z.enum(["plan", "publish"]),
  action: z.enum(["approve", "edit", "reject"]),
  comment: z.string().max(500).optional(),
  plan: CampaignPlanSchema.partial().optional(),
  copies: z
    .array(
      z.object({
        id: z.string(),
        title: z.string().max(120).optional(),
        body: z.string().max(2000).optional(),
      }),
    )
    .optional(),
});
export type ApprovalDecision = z.infer<typeof ApprovalDecisionSchema>;

export const ExportArtifactSchema = z.object({
  synthetic: z.literal(true),
  disclaimer: z.string(),
  taskId: z.string(),
  goal: z.string(),
  plan: CampaignPlanSchema,
  products: z.array(RankedProductSchema),
  copies: z.array(AffiliateCopySchema),
  links: z.array(TrackingLinkSchema),
  compliance: z.object({
    final: ComplianceReportSchema,
    history: z.array(ComplianceReportSchema),
  }),
  cost: CostLedgerSchema,
  toolCallCount: z.number().int().nonnegative(),
});
export type ExportArtifact = z.infer<typeof ExportArtifactSchema>;

export const ToolNameSchema = z.enum([
  "search_products",
  "rank_products",
  "generate_copy",
  "compliance_check",
  "build_tracking_link",
]);
export type ToolName = z.infer<typeof ToolNameSchema>;

export const TaskEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("step"),
    step: z.string(),
    title: z.string(),
    detail: z.string().optional(),
    level: z.enum(["info", "ok", "warn", "danger"]),
  }),
  z.object({
    type: z.literal("token"),
    channel: z.enum(["plan", "copy", "log"]),
    text: z.string(),
  }),
  z.object({
    type: z.literal("tool_call"),
    callId: z.string(),
    name: ToolNameSchema,
    args: z.unknown(),
    modelArgs: z.unknown(),
  }),
  z.object({
    type: z.literal("tool_result"),
    callId: z.string(),
    name: ToolNameSchema,
    ok: z.boolean(),
    result: z.unknown(),
  }),
  z.object({
    type: z.literal("approval_required"),
    stage: z.enum(["plan", "publish"]),
    plan: CampaignPlanSchema.nullable(),
    products: z.array(RankedProductSchema).optional(),
    copies: z.array(AffiliateCopySchema).optional(),
    links: z.array(TrackingLinkSchema).optional(),
    compliance: ComplianceReportSchema.nullable().optional(),
  }),
  z.object({
    type: z.literal("approval_received"),
    decision: ApprovalDecisionSchema,
  }),
  z.object({
    type: z.literal("compliance"),
    report: ComplianceReportSchema,
    pass: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal("cost"),
    cost: CostLedgerSchema,
    deltaUsd: z.number(),
  }),
  z.object({
    type: z.literal("artifact"),
    artifact: ExportArtifactSchema,
  }),
  z.object({
    type: z.literal("error"),
    message: z.string(),
  }),
  z.object({
    type: z.literal("done"),
    status: TaskStatusSchema,
  }),
]);
export type TaskEventBody = z.infer<typeof TaskEventSchema>;

export const StoredEventSchema = TaskEventSchema.and(
  z.object({
    seq: z.number().int().positive(),
    taskId: z.string(),
    createdAt: z.number().int(),
  }),
);
export type StoredEvent = z.infer<typeof StoredEventSchema>;

export const CreateTaskSchema = z.object({
  goal: z.string().trim().min(2, "目标至少 2 个字").max(400, "目标最多 400 字"),
});

export const TOOL_LABELS: Record<ToolName, string> = {
  search_products: "检索商品",
  rank_products: "排序商品",
  generate_copy: "生成文案",
  compliance_check: "合规检查",
  build_tracking_link: "生成追踪链接",
};

export const STATUS_LABELS: Record<TaskStatus, string> = {
  created: "已创建",
  planning: "规划中",
  awaiting_plan_approval: "待确认方案",
  executing: "执行中",
  compliance: "合规复核",
  awaiting_publish_approval: "待确认发布",
  exporting: "导出中",
  completed: "已完成",
  rejected: "已驳回",
  failed: "已停止",
};

export const ARTIFACT_DISCLAIMER =
  "演示数据：商品、达人、佣金率、转化率与追踪链接均为合成内容，不代表任何真实商家、平台或创作者。";
