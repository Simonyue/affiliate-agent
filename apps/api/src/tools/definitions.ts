import { z } from "zod";
import { CategorySchema, type ToolName } from "@affiliate/shared";
import type { ToolDefinition } from "../llm/types";

export const SearchArgsSchema = z.object({
  category: CategorySchema.optional(),
  keyword: z.string().optional(),
  minCommission: z.number().min(0).max(1).optional(),
  limit: z.number().int().min(1).max(30).optional(),
});

export const RankArgsSchema = z.object({
  productIds: z.array(z.string()).optional(),
  limit: z.number().int().min(1).max(12).optional(),
});

export const CopyArgsSchema = z.object({
  productIds: z.array(z.string()).optional(),
  kolIds: z.array(z.string()).optional(),
  rewrite: z.boolean().optional(),
  notes: z.string().optional(),
});

export const ComplianceArgsSchema = z.object({
  texts: z
    .array(
      z.object({
        id: z.string(),
        text: z.string(),
      }),
    )
    .optional(),
});

export const LinkArgsSchema = z.object({
  productIds: z.array(z.string()).optional(),
  kolIds: z.array(z.string()).optional(),
});

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: "search_products",
    description: "从合成演示商品库按品类、关键词、最低佣金率检索商品。不要编造商品。",
    parameters: {
      type: "object",
      properties: {
        category: { type: "string", enum: ["美妆", "护肤", "个护", "母婴", "食品", "家居", "数码", "运动"] },
        keyword: { type: "string" },
        minCommission: { type: "number" },
        limit: { type: "integer" },
      },
    },
  },
  {
    name: "rank_products",
    description: "按期望佣金（价格 × 佣金率 × 预估转化率）给商品排序。预估转化率是合成字段。",
    parameters: {
      type: "object",
      properties: {
        productIds: { type: "array", items: { type: "string" } },
        limit: { type: "integer" },
      },
    },
  },
  {
    name: "generate_copy",
    description: "按达人人设和平台为已选商品写推广文案。必须让读者能识别这是广告。不得使用绝对化用语。",
    parameters: {
      type: "object",
      properties: {
        productIds: { type: "array", items: { type: "string" } },
        kolIds: { type: "array", items: { type: "string" } },
        rewrite: { type: "boolean" },
        notes: { type: "string" },
      },
    },
  },
  {
    name: "compliance_check",
    description: "检查文案是否包含广告法绝对化用语，以及是否有广告或推广披露。",
    parameters: {
      type: "object",
      properties: {
        texts: {
          type: "array",
          items: {
            type: "object",
            properties: { id: { type: "string" }, text: { type: "string" } },
            required: ["id", "text"],
          },
        },
      },
    },
  },
  {
    name: "build_tracking_link",
    description: "为每个达人和商品生成 UTM 追踪链接，sub_id 使用达人 id。",
    parameters: {
      type: "object",
      properties: {
        productIds: { type: "array", items: { type: "string" } },
        kolIds: { type: "array", items: { type: "string" } },
      },
    },
  },
];

export function isToolName(value: string): value is ToolName {
  return TOOL_DEFINITIONS.some((tool) => tool.name === value);
}
