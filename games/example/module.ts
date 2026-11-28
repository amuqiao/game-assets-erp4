// The example game (ADR-0030): the platform's test game and the template for new games. M1 declares one product with
// typed attributes and one leaf Job that runs end to end; the other mechanisms grow with the platform (M2–M4).
import { defineErrors, defineGame, defineJob, defineProduct, z } from "@erp4/sdk";
import { tally } from "./src/server/index.ts";

export const EXAMPLE_ERRORS = defineErrors([
  {
    code: "EXAMPLE_SCORES_TOO_HIGH",
    status: null,
    title: "分数合计超过上限",
    hint: "减少分数个数或数值",
    retryable: false,
  },
]);

export const note = defineProduct({
  id: "note",
  title: "便签",
  description: "一张写着几行字的便签",
  attributes: [
    {
      name: "title",
      title: "标题",
      type: "STRING",
      constraints: { max_length: 40 },
      required: true,
      source: "GIVEN",
      key: true,
    },
    {
      name: "lines",
      title: "行数",
      type: "INTEGER",
      constraints: { min: 1, max: 20 },
      required: true,
      source: "MEASURED",
      key: true,
    },
    {
      name: "mood",
      title: "心情",
      type: "ENUM",
      enum_values: [
        { value: "CALM", title: "平静" },
        { value: "BRIGHT", title: "明快" },
      ],
      required: true,
      source: "GIVEN",
    },
    {
      name: "weight",
      title: "分量",
      type: "DECIMAL",
      constraints: { min: 0 },
      unit: "克",
      required: false,
      source: "MEASURED",
    },
    { name: "pinned", title: "置顶", type: "BOOLEAN", required: false, source: "GIVEN" },
    {
      name: "tags",
      title: "标签",
      type: "LIST",
      item_type: "STRING",
      constraints: { max_items: 5, max_length: 12 },
      required: false,
      source: "GIVEN",
    },
  ],
  title_attribute: "title",
  media: { content: ["text/plain"] },
  appearance: { icon: "FILE_TEXT", color: "CYAN" },
});

/** The fixture leaf Job: sums scores in one step (deterministic, no IO). */
export const notesTally = defineJob({
  type: "notes.tally",
  title: "合计分数",
  description: "把一组分数加起来；合计超过上限时失败",
  kind: "PLAIN",
  execution: "LEAF",
  params: z.strictObject({ scores: z.array(z.int().min(0).max(1000)).min(1).max(50) }),
  result: z.strictObject({ total: z.int(), summary: z.string() }),
  errors: ["EXAMPLE_SCORES_TOO_HIGH"],
  timeout_ms: 60_000,
  async execute(ctx, params) {
    const result = tally(params.scores);
    if (result.total > 10_000) ctx.fail("EXAMPLE_SCORES_TOO_HIGH", `合计 ${result.total}`);
    ctx.log.info("notes.tallied", { total: result.total });
    return result;
  },
});

export const exampleGame = defineGame({
  id: "example",
  title: "示例游戏",
  errorPrefix: "EXAMPLE",
  products: [note],
  jobs: [notesTally],
  errors: EXAMPLE_ERRORS,
});
