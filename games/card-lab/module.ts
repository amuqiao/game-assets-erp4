// card-lab (ADR-0030): a free, deterministic card game for exercising the whole platform chain: products with
// typed attributes and sources, grades, production with preferences, orchestration, batches, presets, and a grade
// curve allocator for albums (exported with the platform's generic ZIP). No gameplay.
import {
  type CurveDeclaration,
  choice,
  curveAllocator,
  defineGame,
  defineJob,
  definePreset,
  defineProduct,
  type GradeDeclaration,
  itemRef,
  z,
} from "@erp4/sdk";
import {
  cardFromInput,
  TEXT_MEDIA_TYPE,
  textFile,
  validateCardContent,
  validateComboContent,
  validateDeckContent,
} from "./src/server/index.ts";
import { cheapest, strongest } from "./src/server/preferences.ts";
import {
  COST_MAX,
  cardText,
  comboText,
  DRAW_MAX,
  deckElements,
  deckText,
  drawCards,
  ELEMENT_TITLES,
  ELEMENTS,
  POWER_MAX,
  RARITIES,
  RARITY_TITLES,
  SEED_LIMIT,
  SYNERGY_MAX,
  seedAt,
  synergyOf,
  TITLE_MAX,
} from "./src/shared/index.ts";

const enumValues = <K extends string>(order: readonly K[], titles: Readonly<Record<K, string>>) =>
  order.map((value) => ({ value, title: titles[value] }));

const ELEMENT_ENUM = enumValues(ELEMENTS, ELEMENT_TITLES);

// ---- Products ----------------------------------------------------------------------------------------------------

/** Ladder, highest first (an item takes the first grade it meets); the last grade is a catch-all, so no card is UNGRADED. */
const CARD_GRADES: readonly GradeDeclaration[] = [
  {
    id: "challenge",
    title: "挑战",
    groups: [
      [{ attribute: "rarity", op: "IN", value: ["epic", "legendary"] }],
      [{ attribute: "power", op: "RANGE", value: { min: 15 } }],
    ],
  },
  {
    id: "casual",
    title: "休闲",
    groups: [
      [{ attribute: "rarity", op: "EQ", value: "rare" }],
      [{ attribute: "power", op: "RANGE", value: { min: 8 } }],
    ],
  },
  { id: "starter", title: "入门", groups: [[{ attribute: "rarity", op: "EXISTS" }]] },
];

/** Example of a ladder over a source path: the lead card's rarity (and the combo's own synergy). */
const COMBO_GRADES: readonly GradeDeclaration[] = [
  { id: "ace", title: "王牌", groups: [[{ attribute: "lead.rarity", op: "IN", value: ["epic", "legendary"] }]] },
  {
    id: "solid",
    title: "稳健",
    groups: [
      [{ attribute: "lead.rarity", op: "EQ", value: "rare" }],
      [{ attribute: "synergy", op: "RANGE", value: { min: 35 } }],
    ],
  },
  { id: "basic", title: "普通", groups: [[{ attribute: "lead.rarity", op: "EXISTS" }]] },
];

export const card = defineProduct({
  id: "card",
  title: "卡",
  description: "一张带元素、稀有度、费用与攻击的卡",
  attributes: [
    {
      name: "title",
      title: "名称",
      type: "STRING",
      constraints: { min_length: 1, max_length: TITLE_MAX },
      required: true,
      source: "GIVEN",
    },
    {
      name: "element",
      title: "元素",
      type: "ENUM",
      enum_values: ELEMENT_ENUM,
      required: true,
      source: "GIVEN",
      key: true,
    },
    {
      name: "rarity",
      title: "稀有度",
      type: "ENUM",
      enum_values: enumValues(RARITIES, RARITY_TITLES),
      required: true,
      source: "MEASURED",
      key: true,
    },
    {
      name: "cost",
      title: "费用",
      type: "INTEGER",
      constraints: { min: 0, max: COST_MAX },
      required: true,
      source: "MEASURED",
      key: true,
    },
    {
      name: "power",
      title: "攻击",
      type: "INTEGER",
      constraints: { min: 0, max: POWER_MAX },
      required: true,
      source: "MEASURED",
      key: true,
    },
  ],
  title_attribute: "title",
  media: { content: [TEXT_MEDIA_TYPE] },
  validate_content: validateCardContent,
  default_grades: CARD_GRADES,
  appearance: { icon: "STAR", color: "PURPLE" },
});

export const combo = defineProduct({
  id: "combo",
  title: "组合",
  description: "一张主卡与一张辅卡组成的组合",
  attributes: [
    {
      name: "title",
      title: "名称",
      type: "STRING",
      constraints: { min_length: 1, max_length: TITLE_MAX },
      required: true,
      source: "GIVEN",
    },
    {
      name: "synergy",
      title: "协同",
      type: "INTEGER",
      constraints: { min: 0, max: SYNERGY_MAX },
      required: true,
      source: "MEASURED",
      key: true,
    },
  ],
  title_attribute: "title",
  media: { content: [TEXT_MEDIA_TYPE] },
  sources: [
    { role: "lead", title: "主卡", product: "card", required: true },
    { role: "support", title: "辅卡", product: "card", required: true },
  ],
  validate_content: validateComboContent,
  default_grades: COMBO_GRADES,
  appearance: { icon: "EXPERIMENT", color: "ORANGE" },
});

export const deck = defineProduct({
  id: "deck",
  title: "卡组",
  description: "以一个组合为核心、可加一张补充卡的卡组",
  attributes: [
    {
      name: "title",
      title: "名称",
      type: "STRING",
      constraints: { min_length: 1, max_length: TITLE_MAX },
      required: true,
      source: "GIVEN",
    },
    {
      name: "elements",
      title: "元素",
      type: "LIST",
      item_type: "ENUM",
      enum_values: ELEMENT_ENUM,
      constraints: { min_items: 1, max_items: ELEMENTS.length },
      required: true,
      source: "MEASURED",
      key: true,
    },
  ],
  title_attribute: "title",
  media: { content: [TEXT_MEDIA_TYPE] },
  sources: [
    { role: "core", title: "核心组合", product: "combo", required: true },
    { role: "extra", title: "补充卡", product: "card", required: false },
  ],
  validate_content: validateDeckContent,
  appearance: { icon: "TROPHY", color: "GEEKBLUE" },
});

// ---- Jobs --------------------------------------------------------------------------------------------------------

const seedParam = z
  .int()
  .min(0)
  .max(SEED_LIMIT - 1);
const elementParam = choice(ELEMENT_TITLES);
const titleParam = z.string().min(1).max(TITLE_MAX).meta({ title: "名称" });

export const drawCard = defineJob({
  type: "card_lab.card_draw",
  title: "抽卡",
  description: `按种子抽 1～${DRAW_MAX} 张卡，可限定元素；按偏好排序并推荐第一张。`,
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "card",
  max_items: DRAW_MAX,
  preferences: { allowed: [strongest.id, cheapest.id], default: strongest.id },
  recommend: 1,
  params: z.strictObject({
    seed: seedParam.optional().meta({ title: "种子", description: "不填则取任务自带的种子；同一种子抽到同样的卡" }),
    count: z.int().min(1).max(DRAW_MAX).default(1).meta({ title: "张数" }),
    element: elementParam.optional().meta({ title: "元素", description: "只抽这种元素的卡，不填不限" }),
  }),
  async execute(ctx, params) {
    const seed = params.seed ?? ctx.seed();
    const cards = drawCards(seed, params.count, params.element);
    return { items: cards.map((c) => ({ attributes: { ...c }, content: textFile(cardText(c)) })) };
  },
});

export const makeCombo = defineJob({
  type: "card_lab.combo_make",
  title: "组合两张卡",
  description: "用主卡与辅卡做一个组合；协同 = 两张卡攻击之和，同元素再加成。",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "combo",
  inputs: ["lead", "support"],
  max_items: 1,
  params: z.strictObject({
    title: titleParam,
    lead: itemRef("card").meta({ title: "主卡" }),
    support: itemRef("card").meta({ title: "辅卡" }),
  }),
  async execute(ctx, params) {
    const lead = cardFromInput("lead", (await ctx.readInput("lead")).attributes);
    const support = cardFromInput("support", (await ctx.readInput("support")).attributes);
    const synergy = synergyOf(lead, support);
    return {
      items: [{ attributes: { title: params.title, synergy }, content: textFile(comboText(params.title, synergy)) }],
    };
  },
});

export const makeDeck = defineJob({
  type: "card_lab.deck_make",
  title: "组卡组",
  description: "以一个组合为核心，按主题元素（可加补充卡的元素）组成卡组；分「草拟」「定稿」两步。",
  kind: "PRODUCTION",
  execution: "ORCHESTRATED",
  product: "deck",
  inputs: ["core", "extra"],
  max_items: 1,
  child_types: [],
  steps: [
    { key: "draft", title: "草拟卡组" },
    { key: "settle", title: "定稿" },
  ],
  flow: [
    { key: "draft", title: "草拟卡组", kind: "STEP", after: [] },
    { key: "settle", title: "定稿", kind: "STEP", after: ["draft"] },
  ],
  params: z.strictObject({
    title: titleParam,
    themes: z.array(elementParam).min(1).max(ELEMENTS.length).meta({ title: "主题元素" }),
    core: itemRef("combo").meta({ title: "核心组合" }),
    extra: itemRef("card").optional().meta({ title: "补充卡", description: "可选；选了则其元素并入卡组" }),
  }),
  async run(ctx, params) {
    const draft = await ctx.step("draft", async () => {
      const extra = await ctx.readOptionalInput("extra");
      return { themes: params.themes, extra: extra === null ? null : cardFromInput("extra", extra.attributes).element };
    });
    const elements = await ctx.step("settle", async () => deckElements(draft.themes, draft.extra));
    return {
      items: [{ attributes: { title: params.title, elements }, content: textFile(deckText(params.title, elements)) }],
    };
  },
});

export const drawBatch = defineJob({
  type: "card_lab.card_draw_batch",
  title: "批量抽卡",
  description: "按元素分几次抽卡，只留下达到目标档位的卡；每次的种子在起始种子上依次加一。",
  kind: "BATCH",
  entry_type: "card_lab.card_draw",
  select: "MATCHED",
  params: z.strictObject({
    seed: seedParam.meta({ title: "起始种子" }),
    draws: z
      .array(
        z.strictObject({
          element: elementParam.meta({ title: "元素" }),
          count: z.int().min(1).max(DRAW_MAX).meta({ title: "张数" }),
        }),
      )
      .min(1)
      .max(20)
      .meta({ title: "各次抽卡" }),
  }),
  plan: (params) =>
    params.draws.map((draw, i) => ({ seed: seedAt(params.seed, i), count: draw.count, element: draw.element })),
});

// ---- Presets -----------------------------------------------------------------------------------------------------

export const drawFivePreset = definePreset({
  key: "draw_five",
  title: "抽 5 张卡",
  description: "固定种子 1 抽 5 张，不限元素：每次得到同样的五张，便于试册与档位。",
  job_type: "card_lab.card_draw",
  params: { seed: 1, count: 5 },
});

export const drawElementPreset = definePreset({
  key: "draw_element",
  title: "按元素抽卡",
  description: "抽 5 张卡，元素由你填。",
  job_type: "card_lab.card_draw",
  params: { count: 5 },
  fill: ["element"],
});

// ---- Allocation -------------------------------------------------------------------------------------------------

/**
 * The cards of an album cycle through the grades 入门 → 休闲 → 挑战 (ADR-0030): the k-th card of the album wants the
 * k-th row, each row matching the card's stored grade. A curve is a parameter of its allocator, never registered alone.
 */
export const cardCurve: CurveDeclaration = {
  product: "card",
  initial: [],
  cycle: [
    { key: "starter", match: { grade: "starter" } },
    { key: "casual", match: { grade: "casual" } },
    { key: "challenge", match: { grade: "challenge" } },
  ],
};

export const cardCurveAllocator = curveAllocator({
  id: "card_curve",
  title: "档位曲线",
  description: "卡按「入门 → 休闲 → 挑战」循环：册里第 k 张卡取对应档位的卡，推荐优先、再最新，不重复用件；缺货留空",
  curve: cardCurve,
  default: true,
});

export const cardLabGame = defineGame({
  id: "card-lab",
  title: "卡牌实验",
  products: [card, combo, deck],
  jobs: [drawCard, makeCombo, makeDeck, drawBatch],
  production_methods: [
    { type: drawCard.type, batch_type: drawBatch.type },
    { type: makeCombo.type },
    { type: makeDeck.type },
  ],
  presets: [drawFivePreset, drawElementPreset],
  preferences: [strongest, cheapest],
  allocators: [cardCurveAllocator],
});
