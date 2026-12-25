import { z } from "@erp4/sdk";
import { expect, test } from "vitest";
import { gameView, jobTypeView, productDeclarationView } from "../../application/projection.ts";
import { album, engineTypes, sticker, stickers } from "../fixtures/registry.ts";

const [bindType, countType, exportType] = engineTypes as [
  (typeof engineTypes)[0],
  (typeof engineTypes)[1],
  (typeof engineTypes)[2],
];

test("a game publishes its id, title and error prefix", () => {
  expect(gameView(stickers)).toEqual({ id: "stickers", title: "贴纸", error_prefix: "STICKERS" });
});

test("a product publishes its facts with nulls for what it does not declare", () => {
  expect(productDeclarationView(album)).toEqual({
    id: "album",
    title: "贴纸册",
    description: "一本贴纸册",
    attributes: [
      {
        name: "name",
        title: "名称",
        type: "STRING",
        item_type: null,
        constraints: {},
        enum_values: null,
        required: true,
        source: "GIVEN",
        unit: null,
        description: null,
        key: false,
      },
    ],
    title_attribute: "name",
    description_attribute: null,
    summary_attributes: null,
    media: {
      content: ["application/json"],
      report: ["application/vnd.erp4.report+json"],
      max_bytes: null,
      fields: null,
      frames: null,
      waveform: null,
      loop: null,
      nine_slice: null,
    },
    slot_attribute: null,
    slot_spec: null,
    sources: [
      {
        role: "cover",
        title: "封面",
        product_id: "sticker",
        required: true,
        many: { min: 1, max: 3 },
        required_on_restore: false,
        propagate: false,
        reference: false,
      },
    ],
    importable: false,
    appearance: null,
    default_grades: null,
  });
});

test("content products publish their limit, import entry and restore rule (ADR-0042)", () => {
  const view = productDeclarationView({
    ...album,
    media: { ...album.media, max_bytes: 1024, frames: { count: "pages" } },
    importable: true,
    review_required: true,
    review_tags: { approved: ["构图完整"], rejected: ["细节过密"] },
    sources: (album.sources ?? []).map((s) => ({ ...s, required_on_restore: true })),
  });
  expect(view.review_required).toBe(true);
  expect(view.review_tags).toEqual({ approved: ["构图完整"], rejected: ["细节过密"] });
  expect([view.media.max_bytes, view.importable, view.sources[0]?.required_on_restore]).toEqual([1024, true, true]);
  // Undeclared `labels`, `layers` and `anchors` publish as null.
  expect(view.media.frames).toEqual({ count: "pages", labels: null, layers: null, anchors: null });
});

test("an audio product publishes the attribute holding its waveform", () => {
  const view = productDeclarationView({ ...album, media: { ...album.media, waveform: "peaks" } });
  expect(view.media.waveform).toBe("peaks");
  expect(productDeclarationView(album).media.waveform).toBeNull();
});

test("a product publishes its description attribute and its loop switch attribute", () => {
  const view = productDeclarationView({
    ...album,
    description_attribute: "blurb",
    media: { ...album.media, loop: "loopable" },
  });
  expect([view.description_attribute, view.media.loop]).toEqual(["blurb", "loopable"]);
  const plain = productDeclarationView(album);
  expect([plain.description_attribute, plain.media.loop]).toEqual([null, null]);
});

test("a product publishes the attributes lists show by default, in declared order", () => {
  expect(productDeclarationView(sticker).summary_attributes).toEqual(sticker.summary_attributes);
});

test("a game production type merges the engine's runtime facts with the game's declaration", () => {
  const view = jobTypeView(bindType, stickers, stickers.jobs[0]);
  expect(view).toMatchObject({
    type: "stickers.bind",
    origin: "GAME",
    kind: "PRODUCTION",
    execution: "LEAF",
    product_ids: ["album"],
    inputs: [{ role: "cover", product_id: "sticker" }],
    retry: { max: 2, backoff_ms: 1000, on: ["INTERNAL_ERROR"] },
    timeout_ms: null,
    queue: "jobs.default",
    preferences: { allowed: [{ id: "neat", title: "整齐", description: "最整齐的" }], default: "neat" },
    max_items: 2,
    paid: true,
    target_kind: null,
  });
  // Parameters are JSON Schema 2020-12 and keep the item reference.
  expect(view.params_schema).toMatchObject({
    $schema: "https://json-schema.org/draft/2020-12/schema",
    properties: { cover: { type: "string", "x-ref": { kind: "ITEM", product: "sticker" } } },
  });
  expect(view.result_schema).toMatchObject({ properties: { items: { type: "array" } } });
});

test("plain and platform types publish their own result schema", () => {
  const plain = jobTypeView(countType, stickers, stickers.jobs[1]);
  expect(plain).toMatchObject({ origin: "GAME", kind: "PLAIN", product_ids: [], timeout_ms: 5000, preferences: null });
  expect(plain.result_schema).toMatchObject({ properties: { total: { type: "integer" } } });
  const platform = jobTypeView(exportType, undefined, undefined);
  expect(platform).toMatchObject({ origin: "PLATFORM", kind: "OBJECT_ACTION", execution: "ORCHESTRATED", paid: false });
});

test("a product publishes its slot attribute, its slot spec as JSON Schema and its nine-slice margins", () => {
  const view = productDeclarationView({
    ...album,
    slot_attribute: "name",
    slot_spec: { schema: z.strictObject({ frames: z.int() }), conditions: () => [] },
    media: { ...album.media, nine_slice: { top: "a", right: "b", bottom: "c", left: "d" } },
  });
  expect(view.slot_attribute).toBe("name");
  expect(view.slot_spec?.schema).toMatchObject({ type: "object", properties: { frames: { type: "integer" } } });
  expect(view.media.nine_slice).toEqual({ top: "a", right: "b", bottom: "c", left: "d" });
});

test("a declared method binds a public entry and its ranked batch to one product", async () => {
  const { defineGame } = await import("@erp4/sdk");
  const batch = {
    type: "stickers.many",
    title: "批量制作",
    description: "批量制作",
    kind: "BATCH",
    entry_type: bindType.type,
    params: z.strictObject({}),
    plan: () => [{}],
    select: "ALL",
    ranking: { recommend: 1, preferences: { allowed: ["neat"], default: "neat" } },
  } as const;
  const declaration = {
    ...stickers,
    jobs: [...stickers.jobs, batch],
    production_methods: [{ type: bindType.type, batch_type: batch.type }],
  } as const;
  const game = defineGame(declaration);
  const expected = {
    entry_type: bindType.type,
    primary_product_id: "album",
    batch_type: batch.type,
    purpose: "STANDARD",
  };
  expect(jobTypeView(bindType, game, game.jobs[0]).production_method).toEqual(expected);
  const view = jobTypeView({ ...bindType, type: batch.type, kind: "BATCH" }, game, batch);
  expect(view.production_method).toEqual(expected);
  expect(view.preferences?.allowed[0]?.title).toBe("整齐");
  expect(() =>
    defineGame({ ...declaration, jobs: [...stickers.jobs, { ...batch, entry_type: "stickers.other" }] }),
  ).toThrow(/batch/);
  expect(() =>
    defineGame({ ...declaration, production_methods: [{ type: bindType.type, primary_product_id: "sticker" }] }),
  ).toThrow(/product/);
  expect(() =>
    defineGame({ ...declaration, production_methods: [{ type: bindType.type }, { type: bindType.type }] }),
  ).toThrow(/duplicate/);
});

test("native and game tasks publish paid supplier usage from their declarations", () => {
  const declared = stickers.jobs[0];
  expect(jobTypeView(bindType, stickers, declared).paid).toBe(true);
  expect(jobTypeView({ ...exportType, paid: true }, undefined, undefined).paid).toBe(true);
  expect(jobTypeView(exportType, undefined, undefined).paid).toBe(false);
});

test("capability axis remains available on both a method and its batch", () => {
  const axis = { key: "size", title: "尺寸", parameter: "size", values: [{ value: "S", title: "小" }] };
  const game = { ...stickers, production_methods: [{ type: bindType.type, batch_type: "stickers.many", axis }] };
  expect(jobTypeView(bindType, game, game.jobs[0]).production_method?.axis).toEqual(axis);
  expect(jobTypeView({ ...bindType, type: "stickers.many" }, game, game.jobs[0]).production_method?.axis).toEqual(axis);
});

test("job examples preserve declared input and disappear when the declaration has none", () => {
  const base = stickers.jobs[0];
  if (!base) throw Error("Missing job fixture");
  const examples = [
    {
      title: "示例输入",
      params: { cover: "item:example", nested: { size: 2 } },
      diagram: { edges: [{ source: "step:prepare", target: "step:finish" }] },
    },
  ];
  const projected = jobTypeView(bindType, stickers, { ...base, examples });
  expect(projected.examples).toEqual(examples);
  expect(projected.examples).not.toBe(examples);
  expect(projected.examples?.[0]?.diagram?.edges).not.toBe(examples[0]?.diagram.edges);
  expect(jobTypeView(bindType, stickers, base)).not.toHaveProperty("examples");
  expect(jobTypeView(exportType, undefined, undefined)).not.toHaveProperty("examples");
});

test("a related directory links to a method without changing its formal outputs", async () => {
  const { defineGame } = await import("@erp4/sdk");
  const method = { type: bindType.type, related_product_ids: [sticker.id] };
  const game = defineGame({ ...stickers, production_methods: [method] });
  const view = jobTypeView(bindType, game, game.jobs[0]);
  expect(view.product_ids).toEqual([album.id]);
  expect(view.production_method?.related_product_ids).toEqual([sticker.id]);
  for (const ids of [["missing"], [album.id], [sticker.id, sticker.id]]) {
    expect(() => defineGame({ ...stickers, production_methods: [{ ...method, related_product_ids: ids }] })).toThrow(
      /related product/,
    );
  }
});
