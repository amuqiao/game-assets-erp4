// 主题（B2-0005 §1）：只管「画什么」。原件 JSON 与属性一致：名称、中英文描述、类型、题材；生成的另记灵感词与写主题的
// 文本模型。手填登记免费、不调用 AI；批量生成见 `theme-generate.ts`。预设是游戏声明的完整登记参数（ADR-0025 §4），
// 每个题材一条示例，供手填参考与种子脚本。
import { type AttributeValues, definePreset, type PresetDeclaration, type ProducedItem, type z } from "@erp4/sdk";
import { ThemeContent, type ThemeRecordParams } from "./job-schemas.ts";

export const JSON_MEDIA_TYPE = "application/json";

export type ThemeFields = z.output<typeof ThemeContent>;

const FIELDS = [
  "title",
  "subject_zh",
  "subject_en",
  "kind",
  "category",
  "inspiration",
  "text_model",
  "vocab_version",
] as const;

/** 主题的属性与原件：字段顺序固定，同参数同字节；没有的可选字段不写。 */
export function themeItem(fields: ThemeFields): ProducedItem {
  const body: Record<string, string> = {};
  for (const name of FIELDS) {
    const value = fields[name];
    if (value !== undefined) body[name] = value;
  }
  return {
    attributes: { ...body },
    content: { bytes: new TextEncoder().encode(JSON.stringify(body)), media_type: JSON_MEDIA_TYPE },
  };
}

/** `theme.validate_content`：严格读取 JSON（未知字段即错），核对与属性一致。 */
export function validateThemeContent(content: Uint8Array, attributes: AttributeValues): readonly string[] {
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(content));
  } catch {
    return ["内容不是 UTF-8 编码的有效 JSON"];
  }
  const parsed = ThemeContent.safeParse(raw);
  if (!parsed.success) return parsed.error.issues.map((issue) => `${issue.path.join(".") || "(根)"}：${issue.message}`);
  const problems: string[] = [];
  for (const name of FIELDS) if (parsed.data[name] !== attributes[name]) problems.push(`${name} 与属性不一致`);
  return problems;
}

/** 主题读回：画作 Job 从主题件取提示词字段（原件已在入库时校验过，这里仍严格解析）。 */
export function themeFieldsOf(content: Uint8Array): ThemeFields {
  return ThemeContent.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(content)));
}

const preset = (key: string, fields: z.input<typeof ThemeRecordParams>): PresetDeclaration =>
  definePreset({
    key: `theme_${key}`,
    title: `主题：${fields.title}`,
    description: fields.subject_zh,
    job_type: "bead_bus2.theme_record",
    params: fields,
  });

/** 主题预设：13 个题材各一条示例。 */
export const THEME_PRESETS: readonly PresetDeclaration[] = [
  preset("lake", {
    title: "山间湖泊",
    subject_zh: "高山脚下的蓝色湖泊，草地湖岸上长着松树",
    subject_en: "a blue lake below tall mountains with pine trees on a grassy shore",
    kind: "scene",
    category: "landscape",
  }),
  preset("reef", {
    title: "珊瑚礁",
    subject_zh: "蓝色海水里粉色和橙色的珊瑚，夹着绿色海草",
    subject_en: "a coral reef with pink and orange corals and green seaweed in blue water",
    kind: "scene",
    category: "ocean",
  }),
  preset("cactus", {
    title: "盆栽仙人掌",
    subject_zh: "种在陶土盆里、有两条分枝的绿色仙人掌",
    subject_en: "a green cactus with two arms in a terracotta pot",
    kind: "object",
    category: "plant",
  }),
  preset("butterfly", {
    title: "蝴蝶",
    subject_zh: "张开橙黑相间翅膀的蝴蝶，从上方看",
    subject_en: "a butterfly with orange and black wings spread wide, seen from above",
    kind: "object",
    category: "animal",
  }),
  preset("apple", {
    title: "红苹果",
    subject_zh: "带一片绿叶和棕色短柄的红苹果",
    subject_en: "a red apple with one green leaf and a brown stem",
    kind: "object",
    category: "food",
  }),
  preset("house", {
    title: "小房子",
    subject_zh: "红屋顶、黄墙、棕色木门的小房子",
    subject_en: "a small house with a red roof, yellow walls and a brown door",
    kind: "object",
    category: "building",
  }),
  preset("train_bridge", {
    title: "铁路桥",
    subject_zh: "红色火车驶过青山之间河上的石桥",
    subject_en: "a red train crossing a stone bridge over a river between green hills",
    kind: "scene",
    category: "vehicle",
  }),
  preset("umbrella", {
    title: "黄色雨伞",
    subject_zh: "撑开的黄色雨伞，带弯曲的棕色伞柄",
    subject_en: "an open yellow umbrella with a curved brown handle",
    kind: "object",
    category: "item",
  }),
  preset("kite", {
    title: "风筝",
    subject_zh: "红蓝相间的菱形风筝，拖着一串小蝴蝶结尾巴",
    subject_en: "a red and blue diamond kite with a long tail of small bows",
    kind: "object",
    category: "toy",
  }),
  preset("lanterns", {
    title: "灯笼小街",
    subject_zh: "红纸灯笼挂在瓦顶小街上空",
    subject_en: "red paper lanterns hanging over a small street with tiled roofs",
    kind: "scene",
    category: "festival",
  }),
  preset("rocket", {
    title: "火箭",
    subject_zh: "红色尖头、蓝色舷窗、喷着橙色火焰的白色火箭",
    subject_en: "a white rocket with a red nose cone, a blue window and an orange flame",
    kind: "object",
    category: "space",
  }),
  preset("castle", {
    title: "童话城堡",
    subject_zh: "绿色山丘上有高高尖塔的粉色城堡",
    subject_en: "a pink castle with tall pointed towers on a green hill",
    kind: "scene",
    category: "fairy_tale",
  }),
  preset("soccer", {
    title: "足球场",
    subject_zh: "条纹绿草地上，白色球门前的足球",
    subject_en: "a soccer ball in front of a white goal on a striped green field",
    kind: "scene",
    category: "sport",
  }),
];
