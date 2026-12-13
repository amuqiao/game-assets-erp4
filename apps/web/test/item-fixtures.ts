// Item fixtures for the item library (ADR-0037 §1): card-lab's three products as the game declares them, its card
// ladder, a page of item rows, one combo with its lineage, and a report. Checked against the contract with `satisfies`.
// Shared by the jsdom tests (msw) and the Playwright layout checks.
import type { components } from "@erp4/api-types";
import { page } from "./fixtures.ts";

type Schemas = components["schemas"];
type Attribute = Schemas["AttributeDeclaration"];

const REPORT_TYPE = "application/vnd.erp4.report+json";

const attribute = (name: string, title: string, extra: Partial<Attribute>): Attribute => ({
  name,
  title,
  type: "STRING",
  item_type: null,
  constraints: {},
  enum_values: null,
  required: true,
  source: "GIVEN",
  unit: null,
  description: null,
  key: false,
  ...extra,
});

const TITLE = attribute("title", "名称", { constraints: { min_length: 1, max_length: 40 } });
const ELEMENTS = [
  { value: "fire", title: "火" },
  { value: "water", title: "水" },
  { value: "earth", title: "土" },
  { value: "air", title: "风" },
];

export const CARD = {
  id: "card",
  title: "卡",
  description: "一张带元素、稀有度、费用与攻击的卡",
  attributes: [
    TITLE,
    attribute("element", "元素", { type: "ENUM", enum_values: ELEMENTS, key: true }),
    attribute("rarity", "稀有度", {
      type: "ENUM",
      enum_values: [
        { value: "common", title: "普通" },
        { value: "rare", title: "稀有" },
        { value: "epic", title: "史诗" },
        { value: "legendary", title: "传说" },
      ],
      source: "MEASURED",
      key: true,
    }),
    attribute("cost", "费用", { type: "INTEGER", constraints: { min: 0, max: 10 }, source: "MEASURED", key: true }),
    attribute("power", "攻击", { type: "INTEGER", constraints: { min: 0, max: 20 }, source: "MEASURED", key: true }),
  ],
  title_attribute: "title",
  description_attribute: null,
  summary_attributes: null,
  media: {
    content: ["text/plain"],
    report: null,
    max_bytes: null,
    fields: null,
    frames: null,
    waveform: null,
    loop: null,
    nine_slice: null,
  },
  sources: [],
  appearance: { icon: "STAR", color: "PURPLE" },
  slot_attribute: null,
  slot_spec: null,
  importable: false,
  pending: null,
} satisfies Schemas["Product"];

export const COMBO = {
  id: "combo",
  title: "组合",
  description: "一张主卡与一张辅卡组成的组合",
  attributes: [
    TITLE,
    attribute("synergy", "协同", { type: "INTEGER", constraints: { min: 0, max: 60 }, source: "MEASURED", key: true }),
  ],
  title_attribute: "title",
  description_attribute: null,
  summary_attributes: null,
  media: {
    content: ["text/plain"],
    report: [REPORT_TYPE],
    max_bytes: null,
    fields: null,
    frames: null,
    waveform: null,
    loop: null,
    nine_slice: null,
  },
  sources: [
    { role: "lead", title: "主卡", product_id: "card", required: true, many: null, required_on_restore: false },
    { role: "support", title: "辅卡", product_id: "card", required: true, many: null, required_on_restore: false },
  ],
  appearance: { icon: "EXPERIMENT", color: "ORANGE" },
  slot_attribute: null,
  slot_spec: null,
  importable: false,
  pending: null,
} satisfies Schemas["Product"];

export const DECK = {
  id: "deck",
  title: "卡组",
  description: null,
  attributes: [
    TITLE,
    attribute("elements", "元素", {
      type: "LIST",
      item_type: "ENUM",
      enum_values: ELEMENTS,
      constraints: { min_items: 1, max_items: 4 },
      source: "MEASURED",
      key: true,
    }),
  ],
  title_attribute: "title",
  description_attribute: null,
  summary_attributes: null,
  media: {
    content: ["text/plain"],
    report: null,
    max_bytes: null,
    fields: null,
    frames: null,
    waveform: null,
    loop: null,
    nine_slice: null,
  },
  sources: [
    { role: "core", title: "核心组合", product_id: "combo", required: true, many: null, required_on_restore: false },
    { role: "extra", title: "补充卡", product_id: "card", required: false, many: null, required_on_restore: false },
  ],
  appearance: { icon: "TROPHY", color: "GEEKBLUE" },
  slot_attribute: null,
  slot_spec: null,
  importable: false,
  pending: null,
} satisfies Schemas["Product"];

export const CARD_LAB_PRODUCTS = page([CARD, COMBO, DECK]);

export const CARD_LADDER = {
  product_id: "card",
  source: "CODE",
  revision: 0,
  grades: [
    { id: "challenge", title: "挑战", groups: [[{ attribute: "power", op: "RANGE", value: { min: 15 } }]] },
    { id: "casual", title: "休闲", groups: [[{ attribute: "rarity", op: "EQ", value: "rare" }]] },
    { id: "starter", title: "入门", groups: [[{ attribute: "rarity", op: "EXISTS" }]] },
  ],
  code_default: null,
  tombstones: [],
  updated_at: null,
  actions: { save: { allowed: false, reason: "M5" }, reset: { allowed: false, reason: "M5" } },
} satisfies Schemas["GradeLadder"];

export const EMPTY_LADDER = (productId: string) =>
  ({ ...CARD_LADDER, product_id: productId, source: "NONE", grades: [] }) satisfies Schemas["GradeLadder"];

const ACTIONS = {
  delete: { allowed: true },
  play: { allowed: false, reason_code: "PRODUCT_HAS_NO_PLAYER", reason: "产品没有试玩器" },
} satisfies Schemas["ItemRow"]["actions"];

/** UUID-shaped ids: the drawer's `open=item:<id>` only accepts those. */
export const itemId = (n: number) => `01a22530-0000-7000-8000-${String(n).padStart(12, "0")}`;

export const cardRow = (
  n: number,
  title: string,
  attributes: { element: string; rarity: string; cost: number; power: number },
  grade = "starter",
): Schemas["ItemRow"] => ({
  id: itemId(n),
  product_id: "card",
  title,
  grade,
  recommended: n === 1,
  thumbnail: null,
  deleted_at: null,
  purged: false,
  attributes: { title, ...attributes },
  media_type: "text/plain",
  producer_job_id: "01a22530-09d3-7366-9946-e82b11dbfc4d",
  created_at: "2026-11-29T02:43:55.832Z",
  actions: ACTIONS,
});

export const CARD_ROWS = [
  cardRow(1, "fire-21-1", { element: "fire", rarity: "epic", cost: 3, power: 17 }, "challenge"),
  cardRow(2, "water-31-2", { element: "water", rarity: "rare", cost: 5, power: 9 }, "casual"),
  cardRow(3, "air-51-1", { element: "air", rarity: "common", cost: 2, power: 4 }),
];

export const COUNTS_BY_PRODUCT = {
  groups: [
    { key: "card", count: 31 },
    { key: "combo", count: 4 },
    { key: "deck", count: 2 },
  ],
  total: 37,
} satisfies Schemas["ItemCounts"];

export const COUNTS_BY_GRADE = {
  groups: [
    { key: "challenge", count: 1 },
    { key: "casual", count: 1 },
    { key: "starter", count: 1 },
  ],
  total: 3,
} satisfies Schemas["ItemCounts"];

const summary = (
  n: number,
  productId: string,
  title: string,
  grade: string,
): Extract<Schemas["ItemSummary"], { purged: false }> => ({
  id: itemId(n),
  product_id: productId,
  title,
  grade,
  recommended: false,
  thumbnail: null,
  deleted_at: null,
  purged: false,
});

/** The combo 「烈焰潮汐」 made of card 1 (lead) and card 2 (support); it has a report. */
export const COMBO_ITEM = {
  ...summary(10, "combo", "烈焰潮汐", "UNGRADED"),
  purged: false as const,
  attributes: { title: "烈焰潮汐", synergy: 26 },
  media_type: "text/plain",
  producer_job_id: "01a22531-0000-7000-8000-00000000abcd",
  created_at: "2026-11-29T02:46:48.000Z",
  actions: ACTIONS,
  content: { sha256: "a".repeat(64), size_bytes: 33, media_type: "text/plain" },
  report: { sha256: "b".repeat(64), size_bytes: 120, media_type: REPORT_TYPE },
  sources: [
    { role: "lead", position: null, item: summary(1, "card", "fire-21-1", "challenge"), missing: false },
    { role: "support", position: null, item: summary(2, "card", "water-31-2", "casual"), missing: false },
  ],
} satisfies Schemas["Item"];

export const COMBO_LINEAGE = {
  nodes: [
    summary(10, "combo", "烈焰潮汐", "UNGRADED"),
    summary(1, "card", "fire-21-1", "challenge"),
    summary(2, "card", "water-31-2", "casual"),
  ],
  edges: [
    { item_id: itemId(10), source_item_id: itemId(1), role: "lead", position: null },
    { item_id: itemId(10), source_item_id: itemId(2), role: "support", position: null },
  ],
} satisfies Schemas["ItemLineage"];

export const CARD_ITEM = {
  ...summary(1, "card", "fire-21-1", "challenge"),
  purged: false as const,
  attributes: { title: "fire-21-1", element: "fire", rarity: "epic", cost: 3, power: 17 },
  media_type: "text/plain",
  producer_job_id: "01a22530-09d3-7366-9946-e82b11dbfc4d",
  created_at: "2026-11-29T02:43:55.832Z",
  actions: ACTIONS,
  content: { sha256: "c".repeat(64), size_bytes: 38, media_type: "text/plain" },
  report: null,
  sources: [],
} satisfies Schemas["Item"];

export const CARD_LINEAGE = {
  nodes: [summary(1, "card", "fire-21-1", "challenge")],
  edges: [],
} satisfies Schemas["ItemLineage"];

export const COMBO_REPORT = {
  blocks: [
    { kind: "METRIC", label: "协同", value: 26, unit: "点" },
    { kind: "METRIC", label: "同元素加成", value: "无" },
    {
      kind: "SECTION",
      title: "计算过程",
      blocks: [
        {
          kind: "TABLE",
          title: "两张卡",
          columns: [
            { key: "role", label: "角色" },
            { key: "power", label: "攻击" },
          ],
          rows: [
            { role: "主卡", power: 17 },
            { role: "辅卡", power: 9 },
          ],
        },
        { kind: "LIST", title: "说明", entries: ["协同 = 两张卡攻击之和", "不同元素没有加成"] },
      ],
    },
  ],
} satisfies Schemas["ReportDocument"];

/** Many rows: enough to scroll the item library's body in the layout checks. */
export const MANY_CARD_ROWS = {
  items: Array.from({ length: 50 }, (_, index) =>
    cardRow(100 + index, `fire-${100 + index}-0`, {
      element: "fire",
      rarity: "rare",
      cost: index % 11,
      power: index % 21,
    }),
  ),
  total: 120,
  page: 1,
  page_size: 50,
} satisfies Schemas["ItemRowPage"];
