// 卡池夹具（B2-0005 §1）：小而完整的一份数据，测机制，不依赖当前数据文件里的词与权重。
import { type CardInput, parseCardData } from "../../../src/server/card/index.ts";

const pool = (words: string[], source = "GAERP", license = "自有") =>
  ["# title: 池", `# source: ${source}`, `# license: ${license}`, ...words, ""].join("\n");

export const fixtureInput = (): {
  pools: Record<string, string>;
  cardPools: { tiers: unknown[]; slots: Record<string, unknown>[] };
  cardPrompts: Record<string, Record<string, unknown>>;
  contentRules: { word_rules: Record<string, unknown>[]; prompt_bans: Record<string, unknown>[] };
} => ({
  pools: {
    animals: pool(["fox", "cat", "church mouse"], "Wikidata", "CC0"),
    foods: pool(["a donut", "a taco"]),
    roles: pool(["king", "chef"]),
    places: pool(["a beach", "a church"]),
  },
  cardPools: {
    tiers: [
      { key: "subject", title: "主体" },
      { key: "modifier", title: "修饰" },
      { key: "setting", title: "环境" },
    ],
    slots: [
      { key: "subject", tier: "subject", title: "主体", names_item: true, pools: { animals: 3, foods: 1 } },
      { key: "prop", tier: "modifier", title: "道具", none_weight: 1, pools: { foods: 1 } },
      { key: "role", tier: "modifier", title: "职业", none_weight: 1, pools: { roles: 1 } },
      { key: "scene", tier: "setting", title: "场景", pools: { places: 1 } },
    ],
  },
  cardPrompts: {
    designs: {
      pixel: {
        reasoning: "low",
        max_output_tokens: 1000,
        slots: null,
        system: "Plan the composition. Never write about: {{bans}}.{{brief}}",
        user: "{{width}}x{{height}} {{composition}}\n{{words}}",
        fields: {
          title: { title: "title", max: 20, ascii: false, description: "name" },
          subject: { title: "subject", max: 50, ascii: true, description: "subject" },
          background: { title: "background", max: 50, ascii: true, description: "background" },
          design_zh: { title: "design_zh", max: 40, ascii: false, report_only: true, description: "design" },
        },
      },
      scene: {
        reasoning: "low",
        max_output_tokens: 1000,
        slots: ["subject", "scene"],
        system: "Plan. {{brief}}",
        user: "{{width}}x{{height}}\n{{words}}",
        fields: {
          title: { title: "title", max: 20, ascii: false, description: "name" },
          scene_en: {
            title: "scene_en",
            max: 300,
            ascii: true,
            empty_ok: true,
            report_only: true,
            description: "scene",
          },
        },
      },
    },
    images: {
      whole: {
        design: "pixel",
        colors: { weights: { "12": 1, "13": 3 } },
        compact_template: "Icon: {{subject}} {{grid}} {{colors}}.",
        template: "Whole: {{subject}} on {{background}}. {{grid}} {{look}} {{colors}} colors. Avoid: {{bans}}.",
      },
      sprite: {
        design: "pixel",
        colors: { fixed: 9 },
        compact_template: "Face: {{subject}} {{grid}} {{colors}}.",
        template: "Sprite: {{subject}}. {{grid}} {{look}} {{colors}} colors.",
      },
      backdrop: {
        design: "pixel",
        colors: { fixed: 12 },
        compact_template: "Sky: {{background}} {{grid}} {{colors}}.",
        template: "Backdrop: {{background}}. {{grid}} {{colors}} colors.",
      },
    },
    fragments: { look: "Cute and round." },
  },
  contentRules: {
    word_rules: [{ id: "religion", title: "宗教建筑", status: "banned", note: "", words: ["a church"] }],
    prompt_bans: [
      { id: "text", title: "文字", status: "banned", note: "", en: "text", word_rules: [] },
      { id: "people", title: "人物", status: "pending", note: "", en: "people", word_rules: [] },
    ],
  },
});

export const parseFixture = (input: CardInput = fixtureInput()) => parseCardData(input);

/** 解析不合时的报错全文；合格时为空串。 */
export const problemsOf = (input: CardInput): string => {
  try {
    parseCardData(input);
    return "";
  } catch (e) {
    return (e as Error).message;
  }
};
