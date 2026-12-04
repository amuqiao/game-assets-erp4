// 主题（B2-0005 §1）：一张角色卡，只管「画什么」。原件 JSON 与属性一致：名称、小故事、英文描述、类型，以及抽到的
// 角色池、角色与搭配；生成的另记写文案的文本模型与数据版本。手填登记免费、不调用 AI；批量生成见 `theme-generate.ts`。
// 预设是游戏声明的完整登记参数（ADR-0025 §4），首批每个角色池两张示例卡，供手填参考与种子脚本。
import { type AttributeValues, definePreset, type PresetDeclaration, type ProducedItem, type z } from "@erp4/sdk";
import { ThemeContent, type ThemeRecordParams } from "./job-schemas.ts";

export const JSON_MEDIA_TYPE = "application/json";

export type ThemeFields = z.output<typeof ThemeContent>;

const FIELDS = [
  "title",
  "story_zh",
  "subject_en",
  "kind",
  "character_pool",
  "character",
  "pairing",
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
    description: fields.story_zh,
    job_type: "bead_bus2.theme_record",
    params: fields,
  });

/** 主题预设：首批每个角色池两张示例卡（道具、场景各一）。 */
export const THEME_PRESETS: readonly PresetDeclaration[] = [
  preset("fox_firetruck", {
    title: "消防员狐狸",
    story_zh: "小狐狸每天擦亮它的红色消防车，听到铃声第一个冲出去。",
    subject_en: "a fox in a yellow firefighter helmet driving a small red firetruck",
    kind: "object",
    character_pool: "animal",
    character: "fox",
    pairing: "firetruck",
  }),
  preset("panda_lighthouse", {
    title: "守灯塔的熊猫",
    story_zh: "熊猫住在海边的灯塔里，每晚给过往的小船点灯。",
    subject_en: "a panda waving from the balcony of a red and white lighthouse on rocks by the sea",
    kind: "scene",
    character_pool: "animal",
    character: "panda",
    pairing: "lighthouse",
  }),
  preset("unicorn_umbrella", {
    title: "撑伞的独角兽",
    story_zh: "独角兽撑着一把彩虹伞，不让角上的星星被淋湿。",
    subject_en: "a white unicorn holding a rainbow striped umbrella over its golden horn",
    kind: "object",
    character_pool: "fantasy",
    character: "unicorn",
    pairing: "umbrella",
  }),
  preset("dragon_bakery", {
    title: "面包房的小龙",
    story_zh: "小龙用自己的火烤面包，整条街都闻得到香味。",
    subject_en: "a small green dragon baking bread in a bakery, breathing fire into the oven",
    kind: "scene",
    character_pool: "fantasy",
    character: "dragon",
    pairing: "bakery",
  }),
  preset("pig_submarine", {
    title: "开潜水艇的小猪",
    story_zh: "最小的猪这次不盖房子了，它造了一艘砖头潜水艇。",
    subject_en: "a little pig in a captain hat steering a brick-patterned yellow submarine",
    kind: "object",
    character_pool: "fairy_tale",
    character: "The Three Little Pigs",
    pairing: "submarine",
  }),
  preset("puss_castle", {
    title: "城堡里的靴子猫",
    story_zh: "穿靴子的猫在城堡大门前行礼，替主人迎接客人。",
    subject_en: "a cat in tall brown boots and a feathered hat bowing in front of a stone castle gate",
    kind: "scene",
    character_pool: "fairy_tale",
    character: "Puss in Boots",
    pairing: "castle",
  }),
];
