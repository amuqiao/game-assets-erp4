// 主题（B2-0004、B2-0005 §1）：原件 JSON `{ title, subject_en, style_hint? }`，与属性一致；登记免费、不调用 AI。预设是
// 游戏声明的完整登记参数（ADR-0025 §4），分两类：单物体（轮廓简单，供 17×18 单主体留空）与场景（大块物体叠在一到三块
// 背景色上，供 24×28 及以上铺满）；避开成堆小物件、细密质感、人物与动物的脸。
import { type AttributeValues, definePreset, type PresetDeclaration, type ProducedItem, type z } from "@erp4/sdk";
import { ThemeRecordParams } from "./job-schemas.ts";

export const JSON_MEDIA_TYPE = "application/json";

export type ThemeFields = z.output<typeof ThemeRecordParams>;

/** 主题的属性与原件：字段顺序固定，同参数同字节。 */
export function themeItem(fields: ThemeFields): ProducedItem {
  const body: Record<string, string> = {
    title: fields.title,
    subject_en: fields.subject_en,
    ...(fields.style_hint === undefined ? {} : { style_hint: fields.style_hint }),
  };
  return {
    attributes: { ...body },
    content: { bytes: new TextEncoder().encode(JSON.stringify(body)), media_type: JSON_MEDIA_TYPE },
  };
}

/** 原件的合同：与登记参数同一份 schema（未知字段即错）。 */
const ThemeContent = ThemeRecordParams;

/** `theme.validate_content`：严格读取 JSON，核对与属性一致。 */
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
  for (const name of ["title", "subject_en", "style_hint"] as const)
    if (parsed.data[name] !== attributes[name]) problems.push(`${name} 与属性不一致`);
  return problems;
}

/** 主题读回：画作 Job 从主题件取提示词字段（原件已在入库时校验过，这里仍严格解析）。 */
export function themeFieldsOf(content: Uint8Array): ThemeFields {
  return ThemeContent.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(content)));
}

const preset = (key: string, fields: ThemeFields): PresetDeclaration =>
  definePreset({
    key: `theme_${key}`,
    title: `主题：${fields.title}`,
    description: fields.subject_en,
    job_type: "bead_bus2.theme_record",
    params: fields,
  });

/** 主题预设（B2-0005 §1）：20 条，前 16 条单物体，后 4 条场景。 */
export const THEME_PRESETS: readonly PresetDeclaration[] = [
  preset("apple", { title: "红苹果", subject_en: "a red apple with one green leaf and a brown stem" }),
  preset("chick", { title: "小鸡", subject_en: "a round yellow baby chick with an orange beak and feet" }),
  preset("mushroom", { title: "蘑菇", subject_en: "a red mushroom cap with white spots on a cream stem" }),
  preset("sailboat", { title: "帆船", subject_en: "a small sailboat with a white sail and a red hull on blue waves" }),
  preset("cactus", { title: "仙人掌", subject_en: "a green cactus with two arms in a terracotta pot" }),
  preset("watermelon", {
    title: "西瓜",
    subject_en: "a slice of watermelon with red flesh, black seeds and green rind",
  }),
  preset("balloon", {
    title: "热气球",
    subject_en: "a hot air balloon with red and yellow stripes and a brown basket",
  }),
  preset("fish", { title: "小鱼", subject_en: "an orange fish with white stripes and a round eye" }),
  preset("lighthouse", { title: "灯塔", subject_en: "a lighthouse with red and white bands and a yellow light" }),
  preset("snowman", {
    title: "雪人",
    subject_en: "a white snowman with a black hat, orange carrot nose and red scarf",
  }),
  preset("strawberry", { title: "草莓", subject_en: "a red strawberry with yellow seeds and green leaves" }),
  preset("donut", {
    title: "甜甜圈",
    subject_en: "a donut with pink icing and colorful sprinkles, hole in the middle",
  }),
  preset("rocket", { title: "火箭", subject_en: "a white rocket with a red nose cone, blue window and orange flame" }),
  preset("house", { title: "小房子", subject_en: "a small house with a red roof, yellow walls and a brown door" }),
  preset("sunflower", {
    title: "向日葵",
    subject_en: "a sunflower with yellow petals, a brown center and a green stem",
  }),
  preset("penguin", { title: "企鹅", subject_en: "a standing penguin, black back, white belly, orange beak and feet" }),
  preset("island", {
    title: "海边小岛",
    subject_en: "a small sandy island with one palm tree and a red sailboat under a sunset sky",
  }),
  preset("snow_night", {
    title: "雪夜雪人",
    subject_en: "a snowman on a snowy hill at night with a yellow moon and dark pine trees",
  }),
  preset("street_bus", {
    title: "街角巴士",
    subject_en: "a red city bus passing brick buildings with blue windows under a clear sky",
  }),
  preset("forest_stream", {
    title: "林间小溪",
    subject_en: "a blue stream through green hills and round trees under a sky with white clouds",
  }),
];
