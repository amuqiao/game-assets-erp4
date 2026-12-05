// A small frozen registry and the engine types a host would build from it, for the module's tests.
import { defineJob as defineEngineJob } from "@erp4/jobs";
import { createErrorRegistry, type FrozenRegistry, PLATFORM_ERRORS } from "@erp4/platform";
import {
  defineGame,
  defineJob,
  definePreference,
  defineProduct,
  defineTool,
  type GameDeclaration,
  itemRef,
  z,
} from "@erp4/sdk";
import { GAMES_ERRORS } from "../../contract/errors.ts";

export const sticker = defineProduct({
  id: "sticker",
  title: "贴纸",
  attributes: [
    { name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true },
    {
      name: "size",
      title: "尺寸",
      type: "DECIMAL",
      constraints: { min: 0 },
      unit: "cm",
      required: true,
      source: "MEASURED",
    },
  ],
  title_attribute: "name",
  summary_attributes: ["size"],
  media: { content: ["image/png"] },
  appearance: { icon: "STAR" },
});

export const album = defineProduct({
  id: "album",
  title: "贴纸册",
  description: "一本贴纸册",
  attributes: [{ name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN" }],
  title_attribute: "name",
  media: { content: ["application/json"], report: ["application/vnd.erp4.report+json"] },
  sources: [{ role: "cover", title: "封面", product: "sticker", required: true, many: { min: 1, max: 3 } }],
});

const bind = defineJob({
  type: "stickers.bind",
  title: "装订",
  description: "把贴纸装订成册",
  kind: "PRODUCTION",
  product: "album",
  inputs: ["cover"],
  max_items: 2,
  preferences: { allowed: ["neat"], default: "neat" },
  params: z.strictObject({ cover: itemRef("sticker").meta({ title: "封面" }) }),
  paid: true,
  execution: "LEAF",
  async execute() {
    return { items: [] };
  },
});

const count = defineJob({
  type: "stickers.count",
  title: "数贴纸",
  description: "数一数",
  kind: "PLAIN",
  execution: "LEAF",
  params: z.strictObject({ n: z.int().min(1).meta({ title: "张数" }) }),
  result: z.strictObject({ total: z.int() }),
  async execute(_ctx, params) {
    return { total: params.n };
  },
});

export const stickers: GameDeclaration = defineGame({
  id: "stickers",
  title: "贴纸",
  errorPrefix: "STICKERS",
  products: [sticker, album],
  jobs: [bind, count],
  preferences: [
    definePreference({ id: "neat", title: "整齐", description: "最整齐的", rank: (c) => c.map((x) => x.index) }),
  ],
  tools: [
    defineTool({
      name: "sum",
      title: "求和",
      description: "把一组数加起来",
      input: z.strictObject({ values: z.array(z.number()).min(1) }),
      output: z.strictObject({ total: z.number() }),
      run: ({ values }) => ({ total: values.reduce((a, b) => a + b, 0) }),
      examples: [{ values: [1, 2] }],
    }),
    defineTool({
      name: "broken",
      title: "坏工具",
      description: "对任何入参都抛错",
      input: z.strictObject({}),
      output: z.strictObject({ never: z.number() }),
      run: () => {
        throw new RangeError("no way");
      },
      examples: [{}],
    }),
    defineTool({
      name: "liar",
      title: "说谎的工具",
      description: "返回不合出参 schema 的结果",
      input: z.strictObject({}),
      output: z.strictObject({ count: z.int() }),
      run: () => ({ count: 1.5 }),
      examples: [{}],
    }),
  ],
});

export const other: GameDeclaration = defineGame({
  id: "other",
  title: "另一个",
  errorPrefix: "OTHER",
  products: [],
  jobs: [],
});

export function registryOf(games: readonly GameDeclaration[]): FrozenRegistry {
  return {
    games,
    game: (id) => games.find((g) => g.id === id),
    errors: createErrorRegistry([...PLATFORM_ERRORS, ...GAMES_ERRORS]),
  };
}

/** What the engine runs for this registry: the two game types plus one platform module type. */
export const engineTypes = [
  defineEngineJob({
    type: "stickers.bind",
    title: "装订",
    description: "把贴纸装订成册",
    visibility: "PUBLIC",
    kind: "PRODUCTION",
    execution: "LEAF",
    params: z.strictObject({ cover: itemRef("sticker").meta({ title: "封面" }) }),
    // The platform's production shell, as the host registers it.
    result: z.strictObject({ items: z.array(z.strictObject({ item_id: z.string() })) }),
    errors: [],
    queue: "jobs.default",
    retry: { max: 2, backoff_ms: 1000, on: ["INTERNAL_ERROR"] },
    async execute() {
      return { items: [] };
    },
  }),
  defineEngineJob({
    type: "stickers.count",
    title: "数贴纸",
    description: "数一数",
    visibility: "PUBLIC",
    kind: "PLAIN",
    execution: "LEAF",
    params: z.strictObject({ n: z.int().min(1).meta({ title: "张数" }) }),
    result: z.strictObject({ total: z.int() }),
    errors: [],
    queue: "jobs.default",
    timeout_ms: 5000,
    async execute(_ctx, params) {
      return { total: params.n };
    },
  }),
  defineEngineJob({
    type: "albums.export",
    title: "导出册",
    description: "平台的导出",
    visibility: "PUBLIC",
    kind: "OBJECT_ACTION",
    execution: "ORCHESTRATED",
    params: z.strictObject({ album_id: z.string() }),
    result: z.strictObject({ files: z.array(z.string()) }),
    errors: [],
    queue: "jobs.orchestration",
    childTypes: [],
    async run() {
      return { files: [] };
    },
  }),
];
