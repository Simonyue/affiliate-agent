import { ProductSchema, KolSchema, type Kol, type Product, type Category } from "./schemas";

/** Mulberry32. Same seed always yields the same attribute stream. */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Blueprint = {
  category: Category;
  brand: string;
  name: string;
  tags: string[];
};

const BLUEPRINTS: Blueprint[] = [
  ["美妆", "晚棠", "持妆粉底液", ["底妆", "通勤"]],
  ["美妆", "青禾", "柔焦散粉", ["定妆", "油皮"]],
  ["美妆", "雾屿", "丝绒唇釉", ["唇妆", "日常"]],
  ["美妆", "木白", "纤细眉笔", ["眉妆", "新手"]],
  ["美妆", "南风", "净澈卸妆膏", ["卸妆", "敏感"]],
  ["美妆", "澄光", "轻透防晒乳", ["防晒", "通勤"]],
  ["美妆", "拾色", "低饱和腮红", ["腮红", "日常"]],
  ["美妆", "晚照", "定妆喷雾", ["定妆", "补妆"]],
  ["美妆", "青柿", "眼线胶笔", ["眼妆", "新手"]],
  ["美妆", "雾粉", "膏状高光", ["高光", "面部"]],
  ["美妆", "木槿", "纤长睫毛膏", ["睫毛", "日常"]],
  ["美妆", "南枝", "修容盘", ["修容", "立体"]],
  ["护肤", "白茶山", "修护精华", ["屏障", "夜间"]],
  ["护肤", "北岛", "屏障面霜", ["干皮", "换季"]],
  ["护肤", "慢半拍", "酵母爽肤水", ["保湿", "晨间"]],
  ["护肤", "小山茶", "神经酰胺乳液", ["舒缓", "换季"]],
  ["护肤", "纸间", "清洁泥膜", ["清洁", "周末"]],
  ["护肤", "盐白", "氨基酸洁面", ["洁面", "每天"]],
  ["个护", "深林", "头皮磨砂膏", ["头皮", "每周"]],
  ["个护", "暖柿", "植萃护手霜", ["护手", "秋冬"]],
  ["个护", "青柑", "口腔清新喷雾", ["口腔", "随身"]],
  ["个护", "月白", "身体乳", ["身体", "干皮"]],
  ["个护", "河灯", "固体香膏", ["香氛", "通勤"]],
  ["个护", "软雾", "护发精油", ["护发", "毛躁"]],
  ["母婴", "棉野", "婴儿湿巾", ["湿巾", "出门"]],
  ["母婴", "糯米团", "儿童牙刷", ["口腔", "3岁+"]],
  ["母婴", "小航船", "学饮杯", ["喝水", "幼儿"]],
  ["母婴", "云朵毯", "婴儿抱被", ["睡眠", "春秋"]],
  ["母婴", "芽芽", "儿童洗发沐浴", ["洗护", "每天"]],
  ["母婴", "麦浪", "托腹带", ["孕期", "支撑"]],
  ["食品", "澄麦", "烘焙燕麦脆", ["早餐", "燕麦"]],
  ["食品", "焙小山", "坚果碎", ["烘焙", "加料"]],
  ["食品", "青柠社", "果汁软糖", ["零食", "独立装"]],
  ["食品", "慢煮", "挂耳咖啡", ["咖啡", "办公"]],
  ["食品", "山核", "每日坚果", ["坚果", "小包"]],
  ["食品", "甘草", "菊花茶包", ["茶", "下午"]],
  ["家居", "木序", "大豆香薰蜡烛", ["香氛", "客厅"]],
  ["家居", "白瓷", "粗陶马克杯", ["杯具", "桌面"]],
  ["家居", "折叠社", "布艺收纳箱", ["收纳", "卧室"]],
  ["家居", "夜读", "阅读台灯", ["灯具", "书桌"]],
  ["家居", "棉麻社", "水洗抱枕套", ["软装", "沙发"]],
  ["家居", "清水", "玻璃冷水壶", ["茶具", "客厅"]],
  ["数码", "方寸", "移动电源", ["充电", "出行"]],
  ["数码", "线轴", "编织数据线", ["线材", "桌面"]],
  ["数码", "静音社", "耳机收纳盒", ["收纳", "通勤"]],
  ["数码", "桌面研究所", "显示器支架", ["桌面", "办公"]],
  ["数码", "轻键", "机械键帽套装", ["键盘", "桌面"]],
  ["数码", "漫游", "折叠手机支架", ["支架", "追剧"]],
  ["运动", "出跑", "运动水壶", ["补水", "跑步"]],
  ["运动", "拉伸带社", "环形弹力带", ["力量", "居家"]],
  ["运动", "垫上", "防滑瑜伽垫", ["瑜伽", "居家"]],
  ["运动", "节拍", "轴承跳绳", ["有氧", "小场地"]],
  ["运动", "稳腕", "运动护腕", ["保护", "训练"]],
  ["运动", "干爽", "速干运动毛巾", ["毛巾", "健身"]],
].map((row) => {
  const [category, brand, name, tags] = row as [Category, string, string, string[]];
  return { category, brand, name, tags };
});

type KolBlueprint = Omit<Kol, "followerBand" | "synthetic">;

const KOL_BLUEPRINTS: KolBlueprint[] = [
  {
    id: "kol_linxiahe",
    name: "林夏禾",
    platform: "小红书",
    categories: ["美妆"],
    tone: "干脆，少感叹号",
    audience: "通勤妆新手",
    focus: "持妆时长和色号是否踩雷",
    opening: "我习惯把底妆控制在十分钟内说完。",
  },
  {
    id: "kol_zhouwanning",
    name: "周晚宁",
    platform: "抖音",
    categories: ["美妆", "个护"],
    tone: "口播短句",
    audience: "想快速看完色号的人",
    focus: "上嘴或上脸的即时观感和价格带",
    opening: "这条只讲我会不会回购。",
  },
  {
    id: "kol_chenzhipian",
    name: "陈纸片",
    platform: "小红书",
    categories: ["护肤"],
    tone: "成分党，不吓用户",
    audience: "换季容易不舒服的干皮",
    focus: "成分表里有没有她在意的保湿路线",
    opening: "先看配方逻辑，再决定要不要空瓶。",
  },
  {
    id: "kol_sumai",
    name: "苏麦",
    platform: "哔哩哔哩",
    categories: ["护肤", "个护"],
    tone: "慢测评",
    audience: "愿意看完对比的人",
    focus: "使用两周后的肤感变化",
    opening: "视频里我会把用法和停用信号一起说。",
  },
  {
    id: "kol_henanfeng",
    name: "何南风",
    platform: "小红书",
    categories: ["个护"],
    tone: "生活记录",
    audience: "在意气味和携带的人",
    focus: "气味是否扰人和包装是否漏",
    opening: "我只记录自己会放进包里的东西。",
  },
  {
    id: "kol_xuman",
    name: "许慢",
    platform: "抖音",
    categories: ["母婴"],
    tone: "平静，不贩卖焦虑",
    audience: "一岁前后家庭",
    focus: "材质、清洁和是否好收纳",
    opening: "家里已经够吵了，选物就讲实用。",
  },
  {
    id: "kol_jiangxiaoman",
    name: "江小满",
    platform: "小红书",
    categories: ["母婴", "家居"],
    tone: "清单体",
    audience: "准备待产包的人",
    focus: "体积、洗涤和复购周期",
    opening: "清单只留我用完还会再买的。",
  },
  {
    id: "kol_luobeihai",
    name: "罗北海",
    platform: "抖音",
    categories: ["食品"],
    tone: "厨房实拍",
    audience: "自己做早餐的人",
    focus: "配料表长短和实际口味",
    opening: "镜头对着配料表，不对着滤镜。",
  },
  {
    id: "kol_tangci",
    name: "唐瓷",
    platform: "小红书",
    categories: ["家居"],
    tone: "空间克制",
    audience: "小户型租房",
    focus: "尺寸、气味残留和退换",
    opening: "小房间里，多一件就要少一件。",
  },
  {
    id: "kol_hanzhuomian",
    name: "韩桌面",
    platform: "哔哩哔哩",
    categories: ["数码"],
    tone: "参数翻译成人话",
    audience: "整顿桌面的上班族",
    focus: "接口、重量和是否晃",
    opening: "参数我翻成能不能天天用。",
  },
  {
    id: "kol_liangpao",
    name: "梁跑",
    platform: "抖音",
    categories: ["运动"],
    tone: "训练日志",
    audience: "居家练和夜跑的人",
    focus: "防滑、重量和清洗",
    opening: "训练完再评价，不在开箱时下结论。",
  },
  {
    id: "kol_shenqinggan",
    name: "沈青柑",
    platform: "微博",
    categories: ["食品", "个护"],
    tone: "短评",
    audience: "办公室抽屉囤货",
    focus: "独立包装和保质期",
    opening: "抽屉里的位置只有这么大。",
  },
];

export const CATALOG_SEED = 20261113;

export type Catalog = {
  seed: number;
  disclaimer: string;
  products: Product[];
  kols: Kol[];
};

function money(rng: () => number, min: number, max: number): number {
  const value = min + (max - min) * rng();
  return Math.round(value);
}

function rate(rng: () => number, min: number, max: number, digits = 3): number {
  const value = min + (max - min) * rng();
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function generateCatalog(seed = CATALOG_SEED): Catalog {
  const rng = mulberry32(seed);
  const products = BLUEPRINTS.map((item, index) => {
    const product = {
      id: `p_${String(index + 1).padStart(3, "0")}`,
      brand: item.brand,
      name: item.name,
      category: item.category,
      priceCny: money(rng, 29, 469),
      commissionRate: rate(rng, 0.08, 0.32),
      estConversion: rate(rng, 0.012, 0.07, 4),
      tags: item.tags,
      marketplace: "澄光集市" as const,
      synthetic: true as const,
    };
    return ProductSchema.parse(product);
  });

  const bands = ["3万–8万", "8万–15万", "15万–30万", "30万–60万"];
  const kols = KOL_BLUEPRINTS.map((item) =>
    KolSchema.parse({
      ...item,
      followerBand: bands[Math.floor(rng() * bands.length)] ?? bands[0],
      synthetic: true,
    }),
  );

  return {
    seed,
    disclaimer:
      "Synthetic demo catalog generated from a fixed seed. Brands, creators, prices, commission rates, and conversion rates are fictional.",
    products,
    kols,
  };
}

export function expectedCommission(priceCny: number, commissionRate: number, estConversion: number): number {
  return Math.round(priceCny * commissionRate * estConversion * 10000) / 10000;
}
