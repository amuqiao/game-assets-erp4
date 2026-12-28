// 皮肤图与界面图（ADR-0042 §1、§4、§6、§12）：原件核对（宽 = 帧宽 × 帧数、状态名、边距）与量属性；网格的挑选与提示词；
// 两个生产 Job 带画风买一张网格图，切成横条（底边对齐）或按九宫格规整，空格即失败，报告按结论 → 生成 → 工序。

import { createHash } from "node:crypto";
import { type Evidence, ReportDocumentSchema } from "@erp4/sdk";
import { contentBox, decodePng, encodePng } from "@erp4/sdk/png";
import { type ChildCall, runJob, type TestInputItem } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { pixelBusGame } from "../../module.ts";
import {
  deriveAnchorNames,
  gridPrompt,
  layoutFor,
  measureStrip,
  SkinImageGenerateParams,
  skinImage,
  UiImageGenerateParams,
  uiImage,
  validateSkinImage,
  validateUiImage,
} from "../../src/server/skin/index.ts";
import { SKIN_SLOT_SPEC } from "../../src/server/skin/slot-spec.ts";
import { encodeStyle, STYLE_MEDIA_TYPE, styledPrompt } from "../../src/server/style/index.ts";
import { gridSheet, gridSheetPixels } from "./support/grid-sheet.ts";

const solid = (width: number, height: number, alpha = 255) =>
  encodePng({ width, height, data: new Uint8Array(width * height * 4).fill(alpha) });

const REFERENCE: TestInputItem = {
  item_id: "ref-1",
  product: "reference_image",
  attributes: { production_usage: "production", name: "参考", width: 2, height: 2 },
  content: solid(2, 2),
  media_type: "image/png",
};
const STYLE = { description: "", forbidden: "copying shapes", prompt_prefix: "flat toy style" };
const STYLE_ITEM: TestInputItem = {
  item_id: "st-1",
  product: "style",
  attributes: { production_usage: "production", name: "玩具", label: "v1", reference_count: 1 },
  content: encodeStyle(STYLE),
  media_type: STYLE_MEDIA_TYPE,
};
const INPUTS = { style: [STYLE_ITEM], "style.references": [REFERENCE] };
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const reportOf = (bytes: Uint8Array | undefined) =>
  ReportDocumentSchema.parse(JSON.parse(new TextDecoder().decode(bytes ?? new Uint8Array())));
const titles = (bytes: Uint8Array | undefined) =>
  reportOf(bytes).blocks.map((b) => (b.kind === "SECTION" ? b.title : b.kind));

describe("content", () => {
  test("game art classification is optional, freely named and importable without changing UI products", () => {
    expect(skinImage).toMatchObject({ id: "skin_image", title: "游戏美术图", importable: true });
    expect(skinImage.description).toContain("首页插画");
    for (const name of ["usage", "theme"]) {
      expect(skinImage.attributes.find((a) => a.name === name)).toMatchObject({
        type: "STRING",
        source: "GIVEN",
        required: false,
        key: true,
        constraints: { min_length: 1, max_length: 80 },
      });
      expect(uiImage.attributes.some((a) => a.name === name)).toBe(false);
    }
  });

  test("imported anchors: names are lower-case dotted, no repeats; anchor_names follow the anchors in order", () => {
    const bytes = solid(16, 16);
    const base = { frames: 1, frame_width: 16 };
    expect(validateSkinImage(bytes, { ...base, anchors: ["door.l@0.5,1", "hinge@0,0.25"] })).toEqual([]);
    expect(validateSkinImage(bytes, { ...base, anchors: ["doorL@0.5,1"] })[0]).toMatch(/锚点格式不对/);
    expect(validateSkinImage(bytes, { ...base, anchors: ["a@0,0", "a@1,1"] })[0]).toMatch(/重复/);
    expect(deriveAnchorNames({ anchors: ["door.l@0.5,1", "hinge@0,0.25"] })).toEqual({
      anchor_names: ["door.l", "hinge"],
    });
    expect(deriveAnchorNames({})).toEqual({});
  });

  test("a strip's width is frames × frame width; states are one per frame; measured size and alpha", () => {
    const bytes = solid(64, 16, 0);
    expect(validateSkinImage(bytes, { frames: 4, frame_width: 16 })).toEqual([]);
    expect(validateSkinImage(bytes, { frames: 3, frame_width: 16 })[0]).toMatch(/不等于帧宽/);
    expect(validateSkinImage(bytes, { frames: 4, frame_width: 16, states: ["a", "b"] })[0]).toMatch(/状态名 2 个/);
    expect(validateSkinImage(new TextEncoder().encode("x"), { frames: 1, frame_width: 1 })[0]).toMatch(
      /不是可用的 PNG/,
    );
    expect(measureStrip(bytes)).toEqual({ width: 64, height: 16, alpha: true });
    expect(measureStrip(solid(3, 2))).toEqual({ width: 3, height: 2, alpha: false });
  });

  test("a ui image's slice must fit one frame", () => {
    const bytes = solid(40, 20);
    const base = { frames: 2, frame_width: 20, slice_top: 4, slice_bottom: 4, slice_left: 4, slice_right: 4 };
    expect(validateUiImage(bytes, base)).toEqual([]);
    expect(validateUiImage(bytes, { ...base, slice_left: 10, slice_right: 10 })[0]).toMatch(/左右边距/);
    expect(validateUiImage(bytes, { ...base, slice_top: 10, slice_bottom: 10 })[0]).toMatch(/上下边距/);
  });
});

describe("grid and prompt", () => {
  test("a given grid takes the canvas whose cells fit the frame best; frames beyond the grid are refused", () => {
    const layout = layoutFor({ frames: 3, frame_width: 64, frame_height: 32, grid: { columns: 1, rows: 3 } });
    expect([layout.columns, layout.rows]).toEqual([1, 3]);
    expect(layout.cell.width / layout.cell.height).toBeGreaterThan(1.5);
    const parsed = SkinImageGenerateParams.safeParse({
      target_slot: "study.bead",
      prompt: "x",
      style: "st-1",
      frames: 5,
      frame_width: 32,
      frame_height: 32,
      grid: { columns: 2, rows: 2 },
      states: ["a"],
    });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((i) => i.path[0])).toEqual(["grid", "states"]);
  });

  test("a sheet prompt names the grid, the empty cells and each frame; a single frame is the subject", () => {
    const layout = layoutFor({ frames: 3, frame_width: 32, frame_height: 32 });
    const prompt = gridPrompt("a runner", layout, 3, true, ["step 1", "step 2", "step 3"]);
    expect(prompt).toContain(`${layout.columns} columns × ${layout.rows} rows`);
    expect(prompt).toContain("Frame 3: step 3");
    if (layout.columns * layout.rows > 3) expect(prompt).toContain("completely empty");
    expect(gridPrompt("a car", layoutFor({ frames: 1, frame_width: 64, frame_height: 32 }), 1, false, undefined)).toBe(
      "a car",
    );
  });

  test("ui params refuse a slice wider than the frame", () => {
    const parsed = UiImageGenerateParams.safeParse({
      target_slot: "ui.button",
      prompt: "x",
      style: "st-1",
      frame_width: 32,
      frame_height: 32,
      slice: { top: 4, right: 16, bottom: 4, left: 16 },
    });
    expect(parsed.error?.issues.map((i) => i.path[0])).toEqual(["slice"]);
  });
});

const evidence = (id: string, content: Uint8Array): Evidence => ({ id, media_type: "image/png", content });

function run(
  type: string,
  params: Record<string, unknown>,
  sheet: Uint8Array,
  inputs: Record<string, TestInputItem[]> = INPUTS,
) {
  const calls: ChildCall[] = [];
  return {
    calls,
    done: runJob(pixelBusGame, type, params, {
      inputs,
      stubs: {
        "images.generate": (call) => {
          calls.push(call);
          return { result: { evidence_id: "ev-1", model: "fake-flat" }, evidence: [evidence("ev-1", sheet)] };
        },
      },
    }),
  };
}

describe("pixel_bus.skin_image_generate", () => {
  const params = {
    target_slot: "bead.run",
    prompt: "a running bead person",
    style: "st-1",
    frames: 4,
    frame_width: 48,
    frame_height: 48,
    frame_notes: ["contact", "down", "pass", "up"],
  };

  test.each([false, true])(
    "style-free generation accepts text and optional references (reference = %s)",
    async (withReference) => {
      const { style: _style, ...plain } = params;
      const input = withReference ? { ...plain, derived_from_reference: [REFERENCE.item_id] } : plain;
      const layout = layoutFor(input);
      const { calls, done } = run(
        "pixel_bus.skin_image_generate",
        input,
        gridSheet(layout.canvas.width, layout.canvas.height, layout.columns, layout.rows),
        withReference ? { derived_from_reference: [REFERENCE] } : {},
      );
      const { output } = await done;
      expect(calls).toHaveLength(1);
      const sent = calls[0]?.params as { prompt: string; references?: { sha256: string }[] };
      expect(sent.prompt).toContain(gridPrompt(plain.prompt, layout, plain.frames, true, plain.frame_notes));
      expect(sent.prompt).not.toContain(STYLE.prompt_prefix);
      expect(sent.prompt).not.toContain(STYLE.forbidden);
      if (withReference) expect(sent.references).toEqual([{ sha256: sha(REFERENCE.content) }]);
      else expect(sent).not.toHaveProperty("references");
      const produced = output?.items[0];
      expect(validateSkinImage(produced?.content.bytes ?? new Uint8Array(), produced?.attributes ?? {})).toEqual([]);
      const report = JSON.stringify(reportOf(produced?.report?.bytes));
      expect(report).toContain("fake-flat");
      expect(report).not.toContain(STYLE_ITEM.item_id);
      expect(report.includes(REFERENCE.item_id)).toBe(withReference);
    },
  );

  test.each([{ style: "missing-style" }, { style: "" }, { derived_from_reference: ["missing-reference"] }])(
    "explicit missing input is rejected before buying: %j",
    async (extra) => {
      const { style: _style, ...plain } = params;
      const layout = layoutFor(plain);
      const { calls, done } = run(
        "pixel_bus.skin_image_generate",
        { ...plain, ...extra },
        gridSheet(layout.canvas.width, layout.canvas.height, layout.columns, layout.rows),
        {},
      );
      await expect(done).rejects.toMatchObject({ code: "JOB_INPUT_MISSING" });
      expect(calls).toEqual([]);
    },
  );

  test("omitting a style is allowed for game art only; invalid explicit values remain invalid", () => {
    const { style: _style, ...plain } = params;
    expect(SkinImageGenerateParams.safeParse(plain).success).toBe(true);
    for (const style of [null, 12]) expect(SkinImageGenerateParams.safeParse({ ...plain, style }).success).toBe(false);
    const ui = UiImageGenerateParams.safeParse({ ...plain, slice: { top: 4, right: 4, bottom: 4, left: 4 } });
    expect(ui.success).toBe(false);
    expect(ui.error?.issues.map((i) => i.path[0])).toContain("style");
  });

  test("usage and theme are copied verbatim without affecting the image or prompt", async () => {
    const layout = layoutFor(params);
    const png = gridSheet(layout.canvas.width, layout.canvas.height, layout.columns, layout.rows);
    const base = run("pixel_bus.skin_image_generate", params, png);
    const classified = run(
      "pixel_bus.skin_image_generate",
      { ...params, usage: "首页插画", theme: "自由主题：月下果园" },
      png,
    );
    const plain = (await base.done).output?.items[0];
    const item = (await classified.done).output?.items[0];
    expect(item?.attributes).toEqual({
      production_usage: "production",
      ...plain?.attributes,
      usage: "首页插画",
      theme: "自由主题：月下果园",
    });
    expect(item?.content.bytes).toEqual(plain?.content.bytes);
    expect(classified.calls[0]?.params).toEqual(base.calls[0]?.params);
  });

  test.each(["usage", "theme"])("%s allows omission and 1–80 characters but rejects invalid values", (name) => {
    expect(SkinImageGenerateParams.safeParse(params).success).toBe(true);
    for (const value of ["家", "自".repeat(80)])
      expect(SkinImageGenerateParams.safeParse({ ...params, [name]: value }).success).toBe(true);
    for (const value of ["", "自".repeat(81), 1, null])
      expect(SkinImageGenerateParams.safeParse({ ...params, [name]: value }).success).toBe(false);
    const uiParams = { ...params, slice: { top: 4, right: 4, bottom: 4, left: 4 } };
    expect(UiImageGenerateParams.safeParse(uiParams).success).toBe(true);
    expect(UiImageGenerateParams.safeParse({ ...uiParams, [name]: "首页插画" }).success).toBe(false);
  });

  test("one grid image with the style's references becomes a 4-frame strip, feet on one baseline", async () => {
    const layout = layoutFor(params);
    const { calls, done } = run(
      "pixel_bus.skin_image_generate",
      params,
      gridSheet(layout.canvas.width, layout.canvas.height, layout.columns, layout.rows),
    );
    const { output } = await done;
    expect(calls).toHaveLength(1);
    expect(calls[0]?.params).toMatchObject({
      size: `${layout.canvas.width}x${layout.canvas.height}`,
      background: "transparent",
      references: [{ sha256: sha(REFERENCE.content) }],
    });
    expect(String((calls[0]?.params as { prompt?: string } | undefined)?.prompt)).toBe(
      styledPrompt(STYLE, gridPrompt(params.prompt, layout, 4, true, params.frame_notes)),
    );
    const [item] = output?.items ?? [];
    // Only GIVEN attributes: width, height and alpha are measured by the server.
    expect(item?.attributes).toEqual({
      production_usage: "production",
      target_slot: "bead.run",
      frames: 4,
      frame_width: 48,
    });
    const strip = decodePng(item?.content.bytes ?? new Uint8Array());
    expect([strip.width, strip.height]).toEqual([192, 48]);
    expect(validateSkinImage(item?.content.bytes ?? new Uint8Array(), item?.attributes ?? {})).toEqual([]);
    const bottoms = [0, 1, 2, 3].map((f) => {
      const box = contentBox(strip, { x: f * 48, y: 0, width: 48, height: 48 });
      return box === null ? null : box.y + box.height;
    });
    expect(new Set(bottoms).size).toBe(1);
    expect(titles(item?.report?.bytes)).toEqual(["TABLE", "生成", "网格转横条", "规整（缩放与留白）"]);
    expect(JSON.stringify(reportOf(item?.report?.bytes))).toContain('"evidence_id":"ev-1"');
  });

  test("an empty frame cell fails with PIXEL_BUS_GRID_UNMET", async () => {
    const layout = layoutFor(params);
    const { done } = run(
      "pixel_bus.skin_image_generate",
      params,
      gridSheet(layout.canvas.width, layout.canvas.height, layout.columns, layout.rows, [2]),
    );
    await expect(done).rejects.toMatchObject({ code: "PIXEL_BUS_GRID_UNMET" });
  });

  test("a prompt past the image limit fails before buying", async () => {
    const long = {
      ...STYLE_ITEM,
      content: encodeStyle({ ...STYLE, prompt_prefix: "p".repeat(1000), forbidden: "f".repeat(1000) }),
    };
    const calls: ChildCall[] = [];
    const done = runJob(
      pixelBusGame,
      "pixel_bus.skin_image_generate",
      {
        ...params,
        frames: 16,
        prompt: "x".repeat(1000),
        frame_notes: Array.from({ length: 16 }, () => "y".repeat(80)),
      },
      {
        inputs: { ...INPUTS, style: [long] },
        stubs: {
          "images.generate": (call) => {
            calls.push(call);
            return { failed: "IMAGE_PROVIDER_UNAVAILABLE", retryable: false };
          },
        },
      },
    );
    await expect(done).rejects.toMatchObject({ code: "PIXEL_BUS_PROMPT_TOO_LONG" });
    expect(calls).toEqual([]);
  });
});

describe("pixel_bus.ui_image_generate", () => {
  const params = {
    target_slot: "ui.button",
    prompt: "a round play button",
    style: "st-1",
    frames: 3,
    states: ["normal", "pressed", "disabled"],
    channel: "state",
    frame_width: 96,
    frame_height: 40,
    slice: { top: 10, right: 12, bottom: 10, left: 12 },
  };

  test("each state cell is fitted to the delivery size by its slice and joined into a strip", async () => {
    const layout = layoutFor(params);
    const { calls, done } = run(
      "pixel_bus.ui_image_generate",
      params,
      gridSheet(layout.canvas.width, layout.canvas.height, layout.columns, layout.rows),
    );
    const { output } = await done;
    const prompt = String((calls[0]?.params as { prompt?: string } | undefined)?.prompt);
    for (const state of params.states) expect(prompt).toContain(`"${state}" state`);
    expect(prompt).toContain("9-slice");
    const [item] = output?.items ?? [];
    expect(item?.attributes).toEqual({
      production_usage: "production",
      target_slot: "ui.button",
      frames: 3,
      frame_width: 96,
      channel: "state",
      states: ["normal", "pressed", "disabled"],
      slice_top: 10,
      slice_right: 12,
      slice_bottom: 10,
      slice_left: 12,
    });
    const bytes = item?.content.bytes ?? new Uint8Array();
    expect([decodePng(bytes).width, decodePng(bytes).height]).toEqual([288, 40]);
    expect(validateUiImage(bytes, item?.attributes ?? {})).toEqual([]);
    expect(titles(item?.report?.bytes)).toEqual(["TABLE", "生成", "九宫格规整", "横条"]);
  });
});

/** 单格网格图：色块 alpha 只到 254（模型的透明底常这样），四角按 `radius` 切成圆角，块外撒一点 alpha 雾。 */
function foggyRoundedSheet(layout: ReturnType<typeof layoutFor>, radius: number, alpha = 254): Uint8Array {
  const image = gridSheetPixels(layout.canvas.width, layout.canvas.height, layout.columns, layout.rows);
  const { data, width } = image;
  const [x0, y0, x1, y1] = [
    layout.cell.width / 4,
    layout.cell.height / 4,
    (layout.cell.width * 3) / 4,
    (layout.cell.height * 3) / 4,
  ];
  for (let y = Math.floor(y0); y < y1; y++)
    for (let x = Math.floor(x0); x < x1; x++) {
      const [dx, dy] = [
        Math.max(x0 + radius - x, x - (x1 - radius), 0),
        Math.max(y0 + radius - y, y - (y1 - radius), 0),
      ];
      const o = (y * width + x) * 4;
      if (dx * dx + dy * dy > radius * radius) data.fill(0, o, o + 4);
      else data[o + 3] = alpha;
    }
  for (let x = 2; x < 30; x++) data.set([200, 200, 200, 8], (3 * width + x) * 4);
  return encodePng(image);
}

describe("alpha cleanup of single generations", () => {
  const base = { prompt: "a panel", style: "st-1", frames: 1, frame_width: 120, frame_height: 120 };

  test("ui_image_generate lifts alpha 254 to opaque and clears haze, so the product measures as clean alpha", async () => {
    const params = { ...base, target_slot: "ui.panel", slice: { top: 30, right: 30, bottom: 30, left: 30 } };
    const layout = layoutFor(params);
    const { output } = await run("pixel_bus.ui_image_generate", params, foggyRoundedSheet(layout, 20)).done;
    const image = decodePng(output?.items[0]?.content.bytes ?? new Uint8Array());
    const alphas = new Set<number>();
    for (let p = 3; p < image.data.length; p += 4) alphas.add(image.data[p] as number);
    expect(alphas.has(254)).toBe(false);
    expect(alphas.has(8)).toBe(false);
    expect(alphas.has(255)).toBe(true);
  });

  test("skin_image_generate does the same", async () => {
    const params = { ...base, target_slot: "scene.panel" };
    const layout = layoutFor(params);
    const { output } = await run("pixel_bus.skin_image_generate", params, foggyRoundedSheet(layout, 20)).done;
    const image = decodePng(output?.items[0]?.content.bytes ?? new Uint8Array());
    for (let p = 3; p < image.data.length; p += 4) expect(image.data[p]).not.toBe(254);
  });

  test("opaque products keep the model image untouched", async () => {
    const params = {
      ...base,
      target_slot: "ui.panel",
      alpha: false,
      slice: { top: 30, right: 30, bottom: 30, left: 30 },
    };
    const layout = layoutFor(params);
    const { output } = await run("pixel_bus.ui_image_generate", params, foggyRoundedSheet(layout, 0)).done;
    expect(output?.items).toHaveLength(1);
  });
});

describe("nine-slice judgement in ui_image_generate", () => {
  const base = {
    prompt: "a panel",
    style: "st-1",
    frames: 1,
    frame_width: 200,
    frame_height: 200,
    target_slot: "ui.panel",
  };
  const rowOf = (bytes: Uint8Array | undefined) => {
    const table = reportOf(bytes).blocks.find((b) => b.kind === "TABLE" && b.title === "结论");
    const rows = (table as unknown as { rows: Record<string, string>[] }).rows;
    return rows.find((r) => r.item === "九宫格边距") as Record<string, string>;
  };
  const generate = async (slice: number, extra: Record<string, unknown> = {}) => {
    const params = { ...base, slice: { top: slice, right: slice, bottom: slice, left: slice }, ...extra };
    const layout = layoutFor(params);
    const { output } = await run("pixel_bus.ui_image_generate", params, foggyRoundedSheet(layout, 60, 255)).done;
    return rowOf(output?.items[0]?.report?.bytes);
  };

  test("a margin smaller than the measured corner is a problem (corner would be cut), and the suggestion is reported", async () => {
    const row = await generate(5);
    expect(row.verdict).toBe("不通过");
    expect(row.measured).toContain("四角会被切到");
    expect(row.measured).toContain("建议边距");
  });

  test("a margin at the suggestion passes", async () => {
    const small = await generate(5);
    const suggested = Number(/建议边距 上 (\d+)/.exec(small.measured ?? "")?.[1]);
    expect(suggested).toBeGreaterThan(5);
    expect((await generate(Math.min(suggested, 99))).verdict).toBe("通过");
  });
});

describe("opaque background upscale (@3x)", () => {
  const params = {
    target_slot: "scene.backdrop",
    prompt: "a soft backdrop",
    style: "st-1",
    frames: 1,
    frame_width: 1170,
    frame_height: 2532,
    alpha: false,
    upscale: true,
  };

  test("a delivery side above 2048 is refused unless the job declares the upscale", () => {
    expect(SkinImageGenerateParams.safeParse({ ...params, upscale: false }).success).toBe(false);
    expect(SkinImageGenerateParams.safeParse(params).success).toBe(true);
    expect(SkinImageGenerateParams.safeParse({ ...params, frame_height: 4097 }).success).toBe(false);
    expect(SkinImageGenerateParams.safeParse({ ...params, alpha: true }).success).toBe(false);
    expect(SkinImageGenerateParams.safeParse({ ...params, frames: 2, states: ["a", "b"] }).success).toBe(false);
  });

  test("produces the spec size with Lanczos, records provenance, and the product accepts it", async () => {
    const layout = layoutFor(params);
    const { width, height } = layout.canvas;
    const backdrop = new Uint8Array(width * height * 4);
    for (let p = 0; p < width * height; p++)
      backdrop.set([(p % width) % 256, Math.floor(p / width) % 256, 120, 255], p * 4);
    const { output } = await run("pixel_bus.skin_image_generate", params, encodePng({ width, height, data: backdrop }))
      .done;
    const item = output?.items[0];
    const bytes = item?.content.bytes ?? new Uint8Array();
    const image = decodePng(bytes, { max_dimension: 4096 });
    expect([image.width, image.height]).toEqual([1170, 2532]);
    expect(item?.attributes.upscaled_from).toMatch(/^\d+x\d+$/);
    expect(item?.attributes.upscale_process).toBe("resize_lanczos v1");
    expect(titles(item?.report?.bytes)).toContain("放大");
    expect(measureStrip(bytes)).toMatchObject({ width: 1170, height: 2532, alpha: false });
    expect(validateSkinImage(bytes, item?.attributes ?? {})).toEqual([]);
  });

  test("content over 2048 without the provenance attribute is a problem", () => {
    const bytes = encodePng({
      width: 100,
      height: 2100,
      data: new Uint8Array(100 * 2100 * 4).fill(255),
      max_dimension: 4096,
    });
    const attributes = { frames: 1, frame_width: 100 };
    expect(validateSkinImage(bytes, attributes).join()).toContain("超过 2048");
    expect(validateSkinImage(bytes, { ...attributes, upscaled_from: "50x1000" })).toEqual([]);
  });

  test("the slot spec allows large sides only when it declares upscale, and then requires the provenance", () => {
    const spec = { frame_width: 1170, frame_height: 2532, frames: 1, alpha: false };
    expect(SKIN_SLOT_SPEC.schema.safeParse(spec).success).toBe(false);
    const declared = SKIN_SLOT_SPEC.schema.parse({ ...spec, upscale: true });
    expect(SKIN_SLOT_SPEC.conditions(declared)).toContainEqual({ attribute: "upscaled_from", op: "EXISTS" });
    expect(SKIN_SLOT_SPEC.schema.safeParse({ ...spec, frame_height: 5000, upscale: true }).success).toBe(false);
  });
});

test("the palette face must remain unpainted in every runner frame", () => {
  const attrs = { target_slot: "bead.body", frames: 2, frame_width: 10 };
  const data = new Uint8Array(20 * 10 * 4).fill(255);
  const issues = () => validateSkinImage(encodePng({ width: 20, height: 10, data }), attrs);
  data[0] = 0;
  expect(issues()).toEqual([]);
  data[(4 * 20 + 15) * 4] = 0;
  expect(issues().join(" ")).toMatch(/第 2 帧/);
});

test("only the covered layered roof accepts neutral shading and a faint highlight", () => {
  const data = new Uint8Array(10 * 30 * 4).fill(255, 0, 400);
  const issues = (target_slot = "car.body") =>
    validateSkinImage(encodePng({ width: 10, height: 30, data, channels: 4 }), {
      target_slot,
      frames: 1,
      frame_width: 10,
      layers: ["shade", "detail", "highlight"],
    });
  const i = (4 * 10 + 5) * 4;
  data.fill(80, i, i + 3);
  data[i + 803] = 32;
  expect(issues()).toEqual([]);
  expect(issues("art.cell").length).toBeGreaterThan(0);
  for (const [offset, value] of [
    [803, 33],
    [403, 1],
    [3, 254],
    [0, 79],
  ] as const) {
    const saved = data[i + offset] as number;
    data[i + offset] = value;
    expect(issues().length).toBeGreaterThan(0);
    data[i + offset] = saved;
  }
});
