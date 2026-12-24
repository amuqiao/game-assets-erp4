// Hand-written API fixtures (ADR-0037 §1): each is checked against the generated contract with `satisfies`. Shared by
// the jsdom tests (msw) and the Playwright layout checks (route fulfilment).
import type { components, paths } from "@erp4/api-types";

type Json<P extends keyof paths> = paths[P]["get"] extends {
  responses: { 200: { content: { "application/json": infer B } } };
}
  ? B
  : never;
type Schemas = components["schemas"];

export const page = <T>(items: readonly T[]) => ({ items: [...items], total: items.length, page: 1, page_size: 200 });

export const GAMES = page([
  { id: "example", title: "示例游戏", error_prefix: "EXAMPLE" },
  { id: "card-lab", title: "卡牌实验", error_prefix: "CARD" },
]) satisfies Json<"/api/games">;

export const NOTE = {
  id: "note",
  title: "便签",
  description: "一张写着几行字的便签",
  attributes: [
    {
      name: "title",
      title: "标题",
      type: "STRING",
      item_type: null,
      constraints: { max_length: 40 },
      enum_values: null,
      required: true,
      source: "GIVEN",
      unit: null,
      description: null,
      key: true,
    },
    {
      name: "mood",
      title: "心情",
      type: "ENUM",
      item_type: null,
      constraints: {},
      enum_values: [
        { value: "CALM", title: "平静" },
        { value: "BRIGHT", title: "明快" },
      ],
      required: true,
      source: "MEASURED",
      unit: null,
      description: null,
      key: false,
    },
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
  appearance: { icon: "FILE_TEXT", color: "CYAN" },
  slot_attribute: null,
  slot_spec: null,
  importable: false,
  pending: null,
} satisfies Schemas["Product"];

export const PRODUCTS = page([NOTE]) satisfies Json<"/api/games/{game_id}/products">;

export const jobType = (type: string, title: string, extra: Partial<Schemas["JobType"]> = {}): Schemas["JobType"] => ({
  type,
  title,
  description: `${title}的说明`,
  origin: "GAME",
  visibility: "PUBLIC",
  kind: "PLAIN",
  execution: "LEAF",
  product_ids: [],
  production_method: null,
  inputs: [],
  params_schema: {
    type: "object",
    properties: {
      scores: { type: "array", items: { type: "integer", minimum: 0, maximum: 1000 }, minItems: 1, maxItems: 50 },
      label: { type: "string", title: "标签", maxLength: 12 },
    },
    required: ["scores"],
    additionalProperties: false,
  },
  result_schema: { type: "object" },
  error_codes: ["EXAMPLE_SCORES_TOO_HIGH"],
  retry: null,
  timeout_ms: 60_000,
  queue: "default",
  child_types: [],
  preferences: null,
  max_items: null,
  paid: false,
  target_kind: null,
  steps: [],
  ...extra,
});

export const JOB_TYPES = page([
  jobType("example.notes_tally", "合计分数"),
  jobType("example.notes_write", "写便签", { kind: "PRODUCTION", product_ids: ["note"] }),
]) satisfies Json<"/api/games/{game_id}/job-types">;

/** Many rows: enough to scroll the page body in the layout checks. */
export const MANY_JOB_TYPES = page(
  Array.from({ length: 60 }, (_, index) => jobType(`notes.step${index}`, `步骤 ${index}`)),
) satisfies Json<"/api/games/{game_id}/job-types">;

export const SYSTEM_STATUS = {
  database: { status: "UP", migration_version: "0003_games" },
  object_storage: { status: "DOWN" },
  worker: { status: "UP", last_heartbeat_at: "2026-11-29T06:00:00.000Z" },
  play_gateway: { status: "DISABLED", address: null },
} satisfies Json<"/api/system-status">;
