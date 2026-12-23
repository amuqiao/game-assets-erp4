// A small valid game and module set; tests break copies of them on purpose.
import { defineModule, type PlatformServices } from "@erp4/platform";
import {
  type AnyJobDeclaration,
  defineErrors,
  defineGame,
  defineJob,
  definePreference,
  definePreset,
  defineProduct,
  type GameDeclaration,
  gradeRef,
  itemRef,
  type ProductDeclaration,
  type ProductionJobDeclaration,
  z,
} from "@erp4/sdk";
import type { HostModule } from "../../host/assembly/assemble.ts";

function asProduction(job: AnyJobDeclaration): ProductionJobDeclaration {
  if (job.kind !== "PRODUCTION") throw new Error("a production job was expected");
  return job;
}

/** The game's card and deck products (tests spread and break copies of them). */
export function productsOf(game: GameDeclaration): [ProductDeclaration, ProductDeclaration] {
  const [card, deck] = game.products;
  if (card === undefined || deck === undefined) throw new Error("the fixture game has two products");
  return [card, deck];
}

export const card = defineProduct({
  id: "card",
  title: "卡牌",
  attributes: [
    { name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true },
    {
      name: "power",
      title: "战力",
      type: "INTEGER",
      constraints: { min: 0, max: 100 },
      required: true,
      source: "MEASURED",
    },
    {
      name: "rarity",
      title: "稀有度",
      type: "ENUM",
      enum_values: [
        { value: "R", title: "稀有" },
        { value: "SSR", title: "超稀有" },
      ],
      required: true,
      source: "GIVEN",
      key: true,
    },
    {
      name: "tags",
      title: "标签",
      type: "LIST",
      item_type: "STRING",
      constraints: { max_items: 5, max_length: 8 },
      required: false,
      source: "GIVEN",
    },
  ],
  title_attribute: "name",
  media: { content: ["image/png"], report: ["application/vnd.erp4.report+json"] },
  default_grades: [
    {
      id: "S",
      title: "S 档",
      groups: [
        [
          { attribute: "rarity", op: "EQ", value: "SSR" },
          { attribute: "power", op: "RANGE", value: { min: 80 } },
        ],
      ],
    },
    { id: "A", title: "A 档", groups: [[{ attribute: "tags", op: "CONTAINS", value: "hero" }], []] },
  ],
  appearance: { icon: "TROPHY", color: "PURPLE" },
});

export const deck = defineProduct({
  id: "deck",
  title: "卡组",
  attributes: [{ name: "title", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true }],
  title_attribute: "title",
  media: { content: ["application/json"] },
  sources: [
    { role: "lead", title: "主卡", product: "card", required: true },
    { role: "others", title: "其余", product: "card", required: false, many: { min: 0, max: 10 } },
  ],
  default_grades: [{ id: "TOP", title: "顶级", groups: [[{ attribute: "lead.rarity", op: "IN", value: ["SSR"] }]] }],
});

export const cardDraw = asProduction(
  defineJob({
    type: "card_lab.card_draw",
    title: "抽卡",
    description: "抽若干张卡",
    kind: "PRODUCTION",
    product: "card",
    max_items: 10,
    recommend: 3,
    preferences: { allowed: ["power_first"], default: "power_first" },
    params: z.strictObject({
      count: z.int().min(1).max(10).meta({ title: "张数" }),
      theme: z.string().meta({ title: "主题" }),
    }),
    errors: ["CARD_LAB_DECK_EMPTY"],
    execution: "LEAF",
    async execute() {
      return { items: [] };
    },
  }),
);

export const deckBuild = defineJob({
  type: "card_lab.deck_build",
  title: "组卡组",
  description: "用主卡组一副卡组",
  kind: "PRODUCTION",
  product: "deck",
  inputs: ["lead"],
  max_items: 1,
  params: z.strictObject({
    lead: itemRef("card").meta({ title: "主卡" }),
    target: gradeRef("card").optional().meta({ title: "目标档位" }),
  }),
  execution: "ORCHESTRATED",
  child_types: ["card_lab.card_stats"],
  async run() {
    return { items: [] };
  },
});

export const cardBatch = defineJob({
  type: "card_lab.card_draw_many",
  title: "批量抽卡",
  description: "多次抽卡",
  kind: "BATCH",
  entry_type: "card_lab.card_draw",
  select: "ALL",
  params: z.strictObject({ rounds: z.int().min(1).max(50).meta({ title: "轮数" }) }),
  plan: (params) => Array.from({ length: params.rounds }, () => ({ count: 1, theme: "x" })),
});

export const cardStats = defineJob({
  type: "card_lab.card_stats",
  title: "统计",
  description: "统计卡牌",
  kind: "PLAIN",
  params: z.strictObject({}),
  result: z.strictObject({ total: z.int() }),
  errors: ["CARD_LAB_DECK_EMPTY"],
  execution: "LEAF",
  retry: { max: 2, backoff_ms: 1000, on: ["CARD_LAB_DECK_EMPTY"] },
  async execute() {
    return { total: 0 };
  },
});

export function validGame(): GameDeclaration {
  return defineGame({
    id: "card-lab",
    title: "卡牌实验",
    products: [card, deck],
    jobs: [cardDraw, deckBuild, cardBatch, cardStats],
    presets: [
      definePreset({
        key: "quick",
        title: "快抽",
        description: "抽三张",
        job_type: "card_lab.card_draw",
        params: { count: 3, preference: "power_first" },
        fill: ["theme"],
      }),
    ],
    preferences: [
      definePreference({
        id: "power_first",
        title: "战力优先",
        description: "按战力排序",
        rank: (c) => c.map((x) => x.index),
      }),
    ],
    allocators: [
      {
        id: "by_grade",
        title: "按档位",
        description: "按档位分配",
        products: ["card"],
        default: true,
        allocate: () => ({ assignments: [] }),
      },
    ],
    exporters: [{ format: "card-lab.sheet", title: "卡表", description: "导出卡表", export: () => ({ files: [] }) }],
    players: [{ id: "card_viewer", title: "看卡", products: ["card"], uses: ["PREVIEW"], entry: "card.html" }],
    errors: defineErrors([{ code: "CARD_LAB_DECK_EMPTY", status: null, title: "卡池为空", retryable: true }]),
    schedules: [
      { key: "nightly", name: "每夜统计", cron: "0 3 * * *", job: { type: "card_lab.card_stats", params: {} } },
    ],
  });
}

export const platform = {} as PlatformServices;

export function itemsModule(): HostModule {
  return {
    module: defineModule<undefined, { lockAlive(): string }>({
      name: "items",
      depends: ["jobs"],
      errors: [{ code: "ITEM_HAS_HOLDERS", status: 409, title: "件仍被引用", retryable: false }],
      build: (ctx) => ({
        service: { lockAlive: () => `locked via ${ctx.use<{ id: string }>("jobs").id}` },
        routes: [{ method: "GET", url: "/api/games/:game_id/items", handler: async () => [] }],
        trashKinds: [
          {
            kind: "ITEM",
            restoreAfter: [],
            list: async () => ({ entries: [], total: 0 }),
            order: async (_tx, _game, ids) => ids,
            restore: async () => null,
            purge: async () => {},
          },
        ],
      }),
    }),
    packageName: "@erp4/mod-items",
    packageDependencies: ["@erp4/platform", "@erp4/jobs"],
  };
}

export function jobsModule(): HostModule {
  return {
    module: defineModule<undefined, { id: string }>({
      name: "jobs",
      depends: [],
      errors: [{ code: "JOB_TIMEOUT", status: null, title: "超时", retryable: true }],
      build: () => ({
        service: { id: "jobs" },
        queues: [
          { name: "default", workerConcurrency: 4 },
          { name: "images", globalConcurrency: 4, rateLimit: { limitPerPeriod: 50, periodSec: 60 } },
        ],
        jobs: [{ type: "jobs.cleanup_files", queue: "default", errors: ["JOB_TIMEOUT"] }],
        schedules: [
          {
            key: "cleanup_files",
            name: "清理临时文件",
            scope: "PLATFORM",
            cron: "0 * * * *",
            job: { type: "jobs.cleanup_files", params: {} },
          },
        ],
      }),
    }),
    packageName: "@erp4/jobs",
    packageDependencies: ["@erp4/platform"],
  };
}
