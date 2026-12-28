// 组图（ADR-0042 §4、§6，M11 阶段 2a++）：组图原件的核对（格的格式、槽不重复、锚点指向有的槽）；生成按分节模板拼提示词、
// 组图提示词上限 2500、试切写进报告、布局清单写进属性；切分按产品各取各的格，件数不符即失败，统一帧尺寸保持相对大小，
// 带键色时拆层，锚点换算成帧坐标；界面图切分按交付规格做九宫格规整。
import { ReportDocumentSchema } from "@erp4/sdk";
import { blankImage, contentBox, decodePng, encodePng, pickGrid } from "@erp4/sdk/png";
import { runJob, type TestInputItem } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { pixelBusGame } from "../../module.ts";
import { validateSkinImage, validateUiImage } from "../../src/server/skin/index.ts";
import {
  AssetSheetGenerateParams,
  AssetSheetSliceParams,
  parseSpan,
  placeCells,
  SHEET_CANVASES,
  SHEET_PROMPT_MAX,
  sheetLayout,
  validateAssetSheet,
} from "../../src/server/skin/sheet.ts";
import { encodeStyle, STYLE_MEDIA_TYPE } from "../../src/server/style/index.ts";
import { gridSheetPixels, keyedSheet } from "./support/grid-sheet.ts";

const STYLE_ITEM: TestInputItem = {
  item_id: "st-1",
  product: "style",
  attributes: { production_usage: "production", name: "玩具", label: "v1", reference_count: 0 },
  content: encodeStyle({ description: "", forbidden: "", prompt_prefix: "flat toy style" }),
  media_type: STYLE_MEDIA_TYPE,
};
const prompts: string[] = [];
const generate = (params: Record<string, unknown>, sheet: Uint8Array) =>
  runJob(pixelBusGame, "pixel_bus.asset_sheet_generate", params, {
    inputs: { style: [STYLE_ITEM] },
    stubs: {
      "images.generate": (call) => {
        prompts.push(String((call.params as { prompt?: string }).prompt));
        return {
          result: { evidence_id: "ev-1", model: "fake-flat" },
          evidence: [{ id: "ev-1", media_type: "image/png", content: sheet }],
        };
      },
    },
  });
const sheetItem = (content: Uint8Array, attributes: Record<string, unknown>): TestInputItem => ({
  item_id: "sheet-1",
  product: "asset_sheet",
  attributes: { production_usage: "production", label: "车", ...attributes },
  content,
  media_type: "image/png",
});
const slice = (type: string, params: Record<string, unknown>, sheet: TestInputItem) =>
  runJob(pixelBusGame, type, { sliced_from: sheet.item_id, ...params }, { inputs: { sliced_from: [sheet] } });
const reportOf = (bytes: Uint8Array | undefined) =>
  ReportDocumentSchema.parse(JSON.parse(new TextDecoder().decode(bytes ?? new Uint8Array())));
const sections = (bytes: Uint8Array | undefined) =>
  ReportDocumentSchema.parse(JSON.parse(new TextDecoder().decode(bytes ?? new Uint8Array()))).blocks.map((b) =>
    b.kind === "SECTION" ? b.title : b.kind,
  );

const CELLS = [
  { target_slot: "car.red", prompt: "a small car", anchors: ["hinge@0,0.5"] },
  { target_slot: "car.blue", prompt: "a small van" },
  { target_product: "ui_image", target_slot: "ui.play", prompt: "a round play button" },
];
const layout = sheetLayout({ cells: CELLS as never, grid: undefined });
// 网格切分按原件实际尺寸进行。用 128 像素的格子保留色阶、透明边和锚点，画布选型另测。
const cell = { width: 128, height: 128 };
const width = layout.columns * cell.width;
const height = layout.rows * cell.height;
const keyed = keyedSheet(width, height, layout.columns, layout.rows, [3, 4, 5, 6, 7, 8]);
const ATTRS = {
  columns: layout.columns,
  rows: layout.rows,
  cells: ["skin_image:car.red", "skin_image:car.blue", "ui_image:ui.play"],
  anchors: ["car.red:hinge@0,0.5"],
  key_color: "#FF00FF",
  assembly: "cars",
};

describe("asset_sheet content", () => {
  test("cells are product:slot, fit the grid and do not repeat; anchors name a slot of the sheet", () => {
    const png = encodePng(blankImage(8, 8));
    expect(validateAssetSheet(png, ATTRS)).toEqual([]);
    expect(validateAssetSheet(png, { ...ATTRS, columns: 1, rows: 1 })).toEqual(["3 格放不进 1 × 1"]);
    expect(validateAssetSheet(png, { ...ATTRS, cells: ["skin_image:a", "audio:b", "ui_image:a"] })).toEqual([
      "格的格式不对（产品:目标槽）：audio:b",
      "目标槽有重复",
      "锚点指向没有的槽：car.red:hinge@0,0.5",
    ]);
    expect(
      validateAssetSheet(png, { ...ATTRS, anchors: ["car.red:hinge@2,0", "car.red:x@0,0", "car.red:x@1,1"] }),
    ).toEqual(["锚点格式不对（槽:名字@x,y）：car.red:hinge@2,0", "锚点名字有重复：car.red:x@1,1"]);
  });
});

describe("pixel_bus.asset_sheet_generate", () => {
  test("the prompt follows the sectioned template; the layout goes into the attributes; a trial slice is reported", async () => {
    prompts.length = 0;
    const { output } = await generate(
      {
        label: "车",
        style: "st-1",
        prompt: "toy cars from the front above",
        cells: CELLS,
        key: { regions: "the paint" },
        assembly: "cars",
      },
      keyedSheet(layout.canvas.width, layout.canvas.height, layout.columns, layout.rows, [3, 4, 5, 6, 7, 8]),
    );
    const prompt = prompts[0] ?? "";
    for (const section of [
      "SHEET:",
      "CELL CONTENTS:",
      "SHARED VIEW & LIGHT:",
      "BACKGROUND:",
      "FORBIDDEN:",
      "Cell 3: a round play button",
    ])
      expect(prompt).toContain(section);
    expect(prompt).not.toContain("REFERENCE ROLE");
    const [item] = output?.items ?? [];
    expect(item?.attributes).toEqual({ production_usage: "production", label: "车", ...ATTRS });
    expect(validateAssetSheet(item?.content.bytes ?? new Uint8Array(), item?.attributes ?? {})).toEqual([]);
    expect(sections(item?.report?.bytes)).toEqual(["TABLE", "生成", "试切"]);
  });

  test("a prompt over the sheet limit fails before buying", async () => {
    prompts.length = 0;
    const cells = Array.from({ length: 16 }, (_, i) => ({ target_slot: `s${i}`, prompt: "x".repeat(200) }));
    await expect(
      generate({ label: "x", style: "st-1", prompt: "y".repeat(600), cells }, new Uint8Array()),
    ).rejects.toMatchObject({
      code: "PIXEL_BUS_PROMPT_TOO_LONG",
      message: expect.stringContaining(`上限 ${SHEET_PROMPT_MAX}`),
    });
    expect(prompts).toEqual([]);
  });
});

describe("pixel_bus.asset_sheet_slice", () => {
  test("classification validates optional text independently of frame sizing", () => {
    for (const name of ["usage", "theme"]) {
      for (const value of ["家", "自".repeat(80)])
        expect(
          AssetSheetSliceParams.safeParse({
            sliced_from: "sheet-1",
            item_classifications: [{ target_slot: "car.red", [name]: value }],
          }).success,
        ).toBe(true);
      for (const value of ["", "自".repeat(81), 1])
        expect(
          AssetSheetSliceParams.safeParse({
            sliced_from: "sheet-1",
            item_classifications: [{ target_slot: "car.red", [name]: value }],
          }).success,
        ).toBe(false);
    }
  });

  test("classification follows the target slot and unlisted art pieces stay unclassified", async () => {
    const { output } = await slice(
      "pixel_bus.asset_sheet_slice",
      {
        frame: { width: 48, height: 48 },
        item_classifications: [{ target_slot: "car.blue", usage: "首页插画", theme: "月下果园" }],
      },
      sheetItem(keyed, ATTRS),
    );
    expect(output?.items.map((i) => [i.attributes.target_slot, i.attributes.usage, i.attributes.theme])).toEqual([
      ["car.red", undefined, undefined],
      ["car.blue", "首页插画", "月下果园"],
    ]);
  });

  test.each(["missing.slot", "ui.play"])("classification rejects unknown or non-art slot %s", async (target_slot) => {
    await expect(
      slice(
        "pixel_bus.asset_sheet_slice",
        { item_classifications: [{ target_slot, usage: "首页插画" }] },
        sheetItem(keyed, ATTRS),
      ),
    ).rejects.toMatchObject({ code: "PIXEL_BUS_SHEET_UNMET", message: expect.stringContaining(target_slot) });
  });

  test("classification rejects duplicate target slots", async () => {
    const classification = { target_slot: "car.red", theme: "果园" };
    await expect(
      slice(
        "pixel_bus.asset_sheet_slice",
        { item_classifications: [classification, classification] },
        sheetItem(keyed, ATTRS),
      ),
    ).rejects.toThrow(/目标槽有重复/);
  });

  test("skin cells become one layered item each, sourced from the sheet, with assembly and frame anchors", async () => {
    const { output } = await slice(
      "pixel_bus.asset_sheet_slice",
      { frame: { width: 96, height: 96 } },
      sheetItem(keyed, ATTRS),
    );
    const items = output?.items ?? [];
    expect(items.map((i) => [i.attributes.target_slot, i.attributes.assembly, i.attributes.frame_width])).toEqual([
      ["car.red", "cars", 96],
      ["car.blue", "cars", 96],
    ]);
    expect(items.map((i) => decodePng(i.content.bytes)).map((p) => [p.width, p.height])).toEqual([
      [96, 288],
      [96, 288],
    ]);
    expect(items[0]?.attributes.layers).toEqual(["shade", "detail", "highlight"]);
    expect(items[0]?.attributes.anchors).toHaveLength(1);
    expect(items[1]?.attributes.anchors).toBeUndefined();
    for (const item of items) expect(validateSkinImage(item.content.bytes, item.attributes)).toEqual([]);
    expect(sections(items[0]?.report?.bytes)).toEqual(["TABLE", "切分", "拆层", "锚点"]);
  });

  test("one scale for the whole sheet keeps relative sizes; without a key color nothing is layered", async () => {
    const { key_color: _, ...plain } = ATTRS;
    const { output } = await slice("pixel_bus.asset_sheet_slice", { scale: 0.5, padding: 0 }, sheetItem(keyed, plain));
    const sizes = (output?.items ?? []).map((i) => decodePng(i.content.bytes)).map((p) => [p.width, p.height]);
    const block = [
      Math.round((Math.floor((cell.width * 3) / 4) - Math.floor(cell.width / 4)) / 2),
      Math.round((Math.floor((cell.height * 3) / 4) - Math.floor(cell.height / 4)) / 2),
    ];
    expect(sizes).toEqual([block, block]);
    expect(output?.items[0]?.attributes.layers).toBeUndefined();
  });

  test("fit_anchor decides where the content sits in the frame: bottom by default, center on request", async () => {
    const { key_color: _, ...plain } = ATTRS;
    const rows = async (params: Record<string, unknown>) => {
      const { output } = await slice(
        "pixel_bus.asset_sheet_slice",
        { frame: { width: 96, height: 160 }, layers: false, ...params },
        sheetItem(keyed, plain),
      );
      const frame = decodePng(output?.items[0]?.content.bytes ?? new Uint8Array());
      const box = contentBox(frame) as { y: number; height: number };
      return { top: box.y, bottom: frame.height - (box.y + box.height) };
    };
    const bottom = await rows({});
    expect(bottom.bottom).toBe(0);
    const centred = await rows({ fit_anchor: "center" });
    expect(Math.abs(centred.top - centred.bottom)).toBeLessThanOrEqual(1);
    const perItem = await rows({
      item_frames: [{ target_slot: "car.red", width: 96, height: 160, fit_anchor: "center" }],
    });
    expect(perItem).toEqual(centred);
  });

  test("opaque parts cover the target frame without transparent padding", async () => {
    const image = blankImage(128, 64);
    image.data.fill(255);
    const source = sheetItem(encodePng(image), {
      columns: 2,
      rows: 1,
      cells: ["skin_image:bus.left", "skin_image:bus.right"],
      alpha: false,
    });
    const result = await slice(
      "pixel_bus.asset_sheet_slice",
      { mode: "grid", frame: { width: 24, height: 48 } },
      source,
    );
    const items = result.output?.items ?? [];
    expect(items).toHaveLength(2);
    for (const item of items) expect(decodePng(item.content.bytes).data.every((value) => value === 255)).toBe(true);
  });

  test("grid recut preserves disconnected parts, rejects empty cells and never repurchases", async () => {
    const raw = blankImage(128, 64);
    for (const left of [3, 35, 70])
      for (let y = 10; y < 50; y++)
        for (let x = left; x < left + 22; x++) raw.data.set([255, 88, 52, 255], (y * 128 + x) * 4);
    const source = sheetItem(encodePng(raw), {
      columns: 2,
      rows: 1,
      cells: ["skin_image:bus.left", "skin_image:bus.right"],
      assembly: "sample",
    });
    const before = prompts.length;
    await expect(slice("pixel_bus.asset_sheet_slice", {}, source)).rejects.toMatchObject({
      code: "PIXEL_BUS_SHEET_UNMET",
    });
    const result = await slice("pixel_bus.asset_sheet_slice", { mode: "grid", padding: 0 }, source);
    const images = result.output?.items.map((i) => decodePng(i.content.bytes)) ?? [];
    expect(images.map((i) => i.width)).toEqual([54, 22]);
    expect(images[0]?.data[30 * 4 + 3]).toBe(0);
    expect(prompts.length).toBe(before);
    const empty = sheetItem(encodePng(blankImage(128, 64)), source.attributes);
    await expect(slice("pixel_bus.asset_sheet_slice", { mode: "grid" }, empty)).rejects.toMatchObject({
      code: "PIXEL_BUS_SHEET_UNMET",
    });
  });

  test("an empty cell or an object in a cell that should be empty fails with PIXEL_BUS_SHEET_UNMET", async () => {
    const missing = encodePng(gridSheetPixels(width, height, layout.columns, layout.rows, [1, 3, 4, 5, 6, 7, 8]));
    await expect(slice("pixel_bus.asset_sheet_slice", {}, sheetItem(missing, ATTRS))).rejects.toMatchObject({
      code: "PIXEL_BUS_SHEET_UNMET",
      message: expect.stringContaining("cell 2 is empty"),
    });
    const extra = encodePng(gridSheetPixels(width, height, layout.columns, layout.rows));
    if (layout.columns * layout.rows > 3)
      await expect(slice("pixel_bus.asset_sheet_slice", {}, sheetItem(extra, ATTRS))).rejects.toMatchObject({
        code: "PIXEL_BUS_SHEET_UNMET",
        message: expect.stringContaining("should be empty"),
      });
  });
});

describe("pixel_bus.asset_sheet_slice_ui", () => {
  test("ui cells are nine-sliced to their delivery size; every ui slot needs a target", async () => {
    const target = {
      target_slot: "ui.play",
      frame_width: 64,
      frame_height: 32,
      slice: { top: 8, right: 8, bottom: 8, left: 8 },
    };
    const { output } = await slice("pixel_bus.asset_sheet_slice_ui", { targets: [target] }, sheetItem(keyed, ATTRS));
    const [item] = output?.items ?? [];
    expect(item?.attributes).toMatchObject({ target_slot: "ui.play", frame_width: 64, slice_left: 8 });
    expect(validateUiImage(item?.content.bytes ?? new Uint8Array(), item?.attributes ?? {})).toEqual([]);
    expect(sections(item?.report?.bytes)).toEqual(["TABLE", "切分", "九宫格规整"]);
    await expect(
      slice(
        "pixel_bus.asset_sheet_slice_ui",
        { targets: [{ ...target, target_slot: "ui.other" }] },
        sheetItem(keyed, ATTRS),
      ),
    ).rejects.toMatchObject({ code: "PIXEL_BUS_SHEET_UNMET", message: expect.stringContaining("缺交付规格：ui.play") });
  });
});

describe("asset_sheet_slice_ui trims the block's transparent padding", () => {
  const target = {
    target_slot: "ui.play",
    frame_width: 64,
    frame_height: 32,
    slice: { top: 8, right: 8, bottom: 8, left: 8 },
  };
  const bytesOf = async (params: Record<string, unknown>) => {
    const { output } = await slice("pixel_bus.asset_sheet_slice_ui", params, sheetItem(keyed, ATTRS));
    return output?.items[0]?.content.bytes ?? new Uint8Array();
  };

  test("margins are relative to the visible panel: the padding around the block does not change the result", async () => {
    const tight = await bytesOf({ padding: 0, targets: [target] });
    const padded = await bytesOf({ padding: 24, targets: [target] });
    expect(padded).toEqual(tight);
  });

  test("zero margins (an icon) are contained and centred on both axes, not stretched", async () => {
    const icon = { ...target, frame_width: 48, frame_height: 32, slice: { top: 0, right: 0, bottom: 0, left: 0 } };
    const image = decodePng(await bytesOf({ padding: 24, targets: [icon] }));
    expect([image.width, image.height]).toEqual([48, 32]);
    const box = contentBox(image) as { x: number; y: number; width: number; height: number };
    expect(Math.abs(box.x + (box.x + box.width) - 48)).toBeLessThanOrEqual(1);
    expect(Math.abs(box.y + (box.y + box.height) - 32)).toBeLessThanOrEqual(1);
    const bottomAnchored = decodePng(await bytesOf({ padding: 24, targets: [{ ...icon, fit_anchor: "bottom" }] }));
    expect(contentBox(bottomAnchored)).toMatchObject({ y: expect.any(Number) });
    const low = contentBox(bottomAnchored) as { y: number; height: number };
    expect(low.y + low.height).toBeGreaterThanOrEqual(31);
  });
});

test("the sheet grid prefers square cells among the canvases", () => {
  expect(sheetLayout({ cells: CELLS as never, grid: undefined })).toEqual(pickGrid(3, 1, SHEET_CANVASES));
});

test("a square grid uses the big square canvas; a row keeps a wide canvas", () => {
  const big = { width: 1536, height: 1536 };
  expect(sheetLayout({ cells: CELLS as never, grid: { columns: 2, rows: 2 } }).canvas).toEqual(big);
  expect(sheetLayout({ cells: CELLS as never, grid: { columns: 3, rows: 1 } }).canvas).not.toEqual(big);
});

describe("cells spanning several grid slots", () => {
  const SPAN_CELLS = [
    { target_product: "ui_image", target_slot: "ui.bar", prompt: "a wide bottom bar", span: { columns: 2, rows: 1 } },
    { target_slot: "car.red", prompt: "a small car" },
    { target_slot: "car.blue", prompt: "a small van" },
  ];
  const grid = { columns: 2, rows: 2 };
  const SPAN_ATTRS = {
    columns: 2,
    rows: 2,
    cells: ["ui_image:ui.bar", "skin_image:car.red", "skin_image:car.blue"],
    spans: ["2x1", "1x1", "1x1"],
  };

  /** The bar is one block across the top two slots (over the line between them); one car in each bottom slot. */
  const spanSheet = ({ width, height } = { width: grid.columns * cell.width, height: grid.rows * cell.height }) => {
    const image = blankImage(width, height);
    const [cw, ch] = [width / 2, height / 2];
    const paint = (fx: number, fy: number, fw: number, fh: number, rgb: number[]) => {
      const [x, y, w, h] = [fx, fy, fw, fh].map(Math.floor) as [number, number, number, number];
      for (let yy = y; yy < y + h; yy++)
        for (let xx = x; xx < x + w; xx++) image.data.set([...rgb, 255], (yy * width + xx) * 4);
    };
    paint(cw * 0.2, ch * 0.3, cw * 1.6, ch * 0.4, [200, 40, 40]);
    paint(cw * 0.3, ch + ch * 0.3, cw * 0.4, ch * 0.4, [40, 200, 40]);
    paint(cw + cw * 0.3, ch + ch * 0.3, cw * 0.4, ch * 0.4, [40, 40, 200]);
    return encodePng(image);
  };

  test("placeCells puts each object at the next free slot and reports what does not fit", () => {
    const whole = { columns: 1, rows: 1 };
    expect(placeCells([{ columns: 2, rows: 1 }, whole, whole], grid)).toEqual({ slots: [0, 2, 3], problems: [] });
    expect(placeCells([whole, { columns: 2, rows: 1 }], grid).problems).toHaveLength(1);
    expect(placeCells([whole, whole, whole, whole, whole], grid).problems).toHaveLength(1);
    expect(parseSpan("2x1")).toEqual({ columns: 2, rows: 1 });
    expect(parseSpan("5x1")).toBeNull();
  });

  test("validation: spans match the cells, parse, and fit the grid", () => {
    const png = encodePng(blankImage(8, 8));
    expect(validateAssetSheet(png, SPAN_ATTRS)).toEqual([]);
    expect(validateAssetSheet(png, { ...SPAN_ATTRS, spans: ["2x1"] })).toEqual(["跨度 1 条，格是 3 个"]);
    expect(validateAssetSheet(png, { ...SPAN_ATTRS, spans: ["9x1", "1x1", "1x1"] })).toEqual([
      "跨度格式不对（列x行，各 1–4）",
    ]);
    expect(validateAssetSheet(png, { ...SPAN_ATTRS, spans: ["1x1", "2x1", "1x1"] })).toHaveLength(1);
  });

  test("generation tells the model which slots one wide object covers, records the spans, and the trial slice keeps it whole", async () => {
    prompts.length = 0;
    const { output } = await generate(
      { label: "底条", style: "st-1", prompt: "flat ui", cells: SPAN_CELLS, grid },
      spanSheet(sheetLayout({ cells: SPAN_CELLS as never, grid }).canvas),
    );
    expect(prompts[0]).toContain("Cells 1, 2 (ONE wide object spanning all of them");
    expect(prompts[0]).toContain("Cell 3: a small car");
    expect(prompts[0]).toContain("Cell 4: a small van");
    expect(output?.items[0]?.attributes).toMatchObject({ cells: SPAN_ATTRS.cells, spans: SPAN_ATTRS.spans });
    const table = reportOf(output?.items[0]?.report?.bytes).blocks.find((b) => b.kind === "TABLE");
    expect(JSON.stringify(table)).toContain("通过");
  });

  test("a span that does not fit is refused when the params are parsed", () => {
    const parsed = AssetSheetGenerateParams.safeParse({
      label: "x",
      style: "st-1",
      prompt: "p",
      grid,
      cells: [
        { target_slot: "a", prompt: "a" },
        { ...SPAN_CELLS[0], target_slot: "b" },
      ],
    });
    expect(parsed.success).toBe(false);
  });

  test("slicing keeps the wide piece whole; per-item frame sizes override the shared frame", async () => {
    const sheet = sheetItem(spanSheet(), SPAN_ATTRS);
    const ui = await slice(
      "pixel_bus.asset_sheet_slice_ui",
      {
        targets: [
          {
            target_slot: "ui.bar",
            frame_width: 300,
            frame_height: 60,
            slice: { top: 10, right: 10, bottom: 10, left: 10 },
          },
        ],
      },
      sheet,
    );
    expect(decodePng(ui.output?.items[0]?.content.bytes ?? new Uint8Array())).toMatchObject({ width: 300, height: 60 });
    const skin = await slice(
      "pixel_bus.asset_sheet_slice",
      {
        frame: { width: 64, height: 64 },
        item_frames: [{ target_slot: "car.blue", width: 128, height: 96 }],
        layers: false,
      },
      sheet,
    );
    const dims = (skin.output?.items ?? []).map((i) => [
      i.attributes.target_slot,
      decodePng(i.content.bytes).width,
      decodePng(i.content.bytes).height,
    ]);
    expect(dims).toEqual([
      ["car.red", 64, 64],
      ["car.blue", 128, 96],
    ]);
  });

  test("item_frames naming a slot the sheet does not have fails; it needs the shared frame", async () => {
    await expect(
      slice(
        "pixel_bus.asset_sheet_slice",
        { frame: { width: 64, height: 64 }, item_frames: [{ target_slot: "nope", width: 64, height: 64 }] },
        sheetItem(spanSheet(), SPAN_ATTRS),
      ),
    ).rejects.toMatchObject({ code: "PIXEL_BUS_SHEET_UNMET" });
    await expect(
      slice(
        "pixel_bus.asset_sheet_slice",
        { item_frames: [{ target_slot: "car.red", width: 64, height: 64 }] },
        sheetItem(spanSheet(), SPAN_ATTRS),
      ),
    ).rejects.toBeDefined();
  });
});
