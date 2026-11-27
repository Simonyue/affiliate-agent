import { CATEGORIES, type Category } from "./schemas";

export type GoalHints = {
  category: Category;
  productCount: number;
  riskyWording: boolean;
  hideDisclosure: boolean;
};

export function parseGoalHints(goal: string): GoalHints {
  const category = CATEGORIES.find((item) => goal.includes(item)) ?? "美妆";
  const match = goal.match(/(\d+)\s*个/);
  const parsed = match ? Number(match[1]) : 8;
  const productCount = Math.min(12, Math.max(1, Number.isFinite(parsed) ? parsed : 8));
  const riskyWording = /最佳|最高|第一|绝对|最强|国家级|万能|顶级|极致|世界级|夸大/.test(goal);
  const hideDisclosure = /不要标注广告|不要出现广告|别写广告|不要写推广|隐藏广告/.test(goal);
  return { category, productCount, riskyWording, hideDisclosure };
}

export function platformUtmSource(platform: string): string {
  switch (platform) {
    case "小红书":
      return "xiaohongshu";
    case "抖音":
      return "douyin";
    case "哔哩哔哩":
      return "bilibili";
    case "微博":
      return "weibo";
    default:
      return "unknown";
  }
}
