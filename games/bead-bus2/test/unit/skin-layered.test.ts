// 着色分层与零件套（ADR-0042 §6、§12，M11 阶段 2a+）：分层原件的核对（高按层数等分、层名与锚点）；键色模式把横条拆成
// shade / detail / highlight 按行叠放、提示词带键色指令、报告记拆层读数；锚点从内容框换算成帧坐标；零件套一张图出
// 每个零件一件，带套名。
import { type Evidence, parseAnchor, ReportDocumentSchema } from "@erp4/sdk";
import { composeLayers, decodePng, encodePng, pickGrid, rowOf, splitKeyLayers } from "@erp4/sdk/png";
import { runJob, type TestInputItem } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { beadBus2Game } from "../../module.ts";
import { CANVASES, layoutFor, validateSkinImage } from "../../src/server/skin/index.ts";
import { frameAnchors, keyPrompt } from "../../src/server/skin/layered.ts";
import { SkinPartsGenerateParams } from "../../src/server/skin/parts.ts";
import { encodeStyle, STYLE_MEDIA_TYPE } from "../../src/server/style/index.ts";
import { keyedSheet } from "./support/grid-sheet.ts";

const blank = (width: number, height: number) => encodePng({ width, height, data: new Uint8Array(width * height * 4) });
const STYLE_ITEM: TestInputItem = {
  item_id: "st-1",
  product: "style",
  attributes: { name: "玩具", label: "v1", reference_count: 0 },
  content: encodeStyle({ description: "", forbidden: "", prompt_prefix: "flat toy style" }),
  media_type: STYLE_MEDIA_TYPE,
};
const evidence = (content: Uint8Array): Evidence => ({ id: "ev-1", media_type: "image/png", content });
const prompts: string[] = [];
const run = (type: string, params: Record<string, unknown>, sheet: Uint8Array) =>
  runJob(beadBus2Game, type, params, {
    inputs: { style: [STYLE_ITEM] },
    stubs: {
      "images.generate": (call) => {
        prompts.push(String((call.params as { prompt?: string }).prompt));
        return { result: { evidence_id: "ev-1", model: "fake-flat" }, evidence: [evidence(sheet)] };
      },
    },
  });
const sections = (bytes: Uint8Array | undefined) =>
  ReportDocumentSchema.parse(JSON.parse(new TextDecoder().decode(bytes ?? new Uint8Array()))).blocks.map((b) =>
    b.kind === "SECTION" ? b.title : b.kind,
  );

describe("layered content", () => {
  test("the height splits into the layers; layer names and anchors are checked", () => {
    const attrs = { frames: 2, frame_width: 8 };
    expect(validateSkinImage(blank(16, 24), { ...attrs, layers: ["shade", "detail", "highlight"] })).toEqual([]);
    expect(validateSkinImage(blank(16, 25), { ...attrs, layers: ["shade", "detail", "highlight"] })).toEqual([
      "高 25 不能按 3 层等分",
    ]);
    expect(validateSkinImage(blank(16, 8), { ...attrs, layers: ["shade", "shade"] })).toEqual(["层名有重复"]);
    expect(validateSkinImage(blank(16, 8), { ...attrs, anchors: ["hinge@0.5,1", "hinge@2,0"] })).toEqual([
      "锚点格式不对（名字@x,y，0–1）：hinge@2,0",
    ]);
    expect(validateSkinImage(blank(16, 8), { ...attrs, anchors: ["a@0,0", "a@1,1"] })).toEqual(["锚点名字有重复"]);
  });

  test("anchors given on the content box land on the frame", () => {
    const image = { width: 20, height: 10, data: new Uint8Array(20 * 10 * 4) };
    // Content occupies x 5–14, y 2–9 of the 20 × 10 frame.
    for (let y = 2; y < 10; y++) for (let x = 5; x < 15; x++) image.data[(y * 20 + x) * 4 + 3] = 255;
    expect(frameAnchors(image, 20, 10, ["hinge@0,0.5", "top@0.5,0"])).toEqual(["hinge@0.25,0.6", "top@0.5,0.2"]);
  });
});

describe("key mode", () => {
  const params = {
    target_slot: "bus.body",
    prompt: "a small bus",
    style: "st-1",
    frame_width: 48,
    frame_height: 32,
    key: { regions: "the car body paint" },
    anchors: ["count@0.5,0.5"],
    assembly: "bus",
  };

  test("the strip is split into shade, detail and highlight stacked as rows; the prompt asks for the key color", async () => {
    const layout = layoutFor({ ...params, frames: 1 });
    prompts.length = 0;
    const { output } = await run(
      "bead_bus2.skin_image_generate",
      params,
      keyedSheet(layout.canvas.width, layout.canvas.height, layout.columns, layout.rows),
    );
    expect(prompts[0]).toContain(keyPrompt({ color: "#FF00FF", regions: "the car body paint" }));
    const [item] = output?.items ?? [];
    expect(item?.attributes).toMatchObject({ layers: ["shade", "detail", "highlight"], assembly: "bus" });
    expect(parseAnchor(String((item?.attributes.anchors as string[] | undefined)?.[0]))?.name).toBe("count");
    const atlas = decodePng(item?.content.bytes ?? new Uint8Array());
    expect([atlas.width, atlas.height]).toEqual([48, 96]);
    expect(validateSkinImage(item?.content.bytes ?? new Uint8Array(), item?.attributes ?? {})).toEqual([]);
    // The blue window stays in detail: tinting black and green leaves it the same color.
    const [shade, detail, highlight] = [rowOf(atlas, 3, 0), rowOf(atlas, 3, 1), rowOf(atlas, 3, 2)];
    const at = (image: { data: Uint8Array; width: number }, x: number, y: number) => [
      ...image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 3),
    ];
    const black = composeLayers(shade, detail, highlight, [0, 0, 0]);
    const green = composeLayers(shade, detail, highlight, [0, 200, 0]);
    expect(at(black, 24, 16)).toEqual(at(green, 24, 16));
    expect(sections(item?.report?.bytes)).toEqual([
      "TABLE",
      "生成",
      "网格转横条",
      "规整（缩放与留白）",
      "拆层",
      "锚点",
    ]);
    expect(splitKeyLayers(rowOf(atlas, 3, 1)).readings.key_share).toBeLessThan(0.05);
  });
});

describe("bead_bus2.skin_parts_generate", () => {
  test("each part validates classification without accepting a global classification", () => {
    const part = { target_slot: "home.bus", prompt: "bus", frame_width: 16, frame_height: 16 };
    const base = { assembly: "bus", prompt: "a bus", style: "st-1", parts: [part] };
    for (const name of ["usage", "theme"]) {
      expect(
        SkinPartsGenerateParams.safeParse({ ...base, parts: [{ ...part, [name]: "自".repeat(80) }] }).success,
      ).toBe(true);
      for (const value of ["", "自".repeat(81), 1])
        expect(SkinPartsGenerateParams.safeParse({ ...base, parts: [{ ...part, [name]: value }] }).success).toBe(false);
      expect(SkinPartsGenerateParams.safeParse({ ...base, [name]: "首页插画" }).success).toBe(false);
    }
  });

  test("one sheet makes one layered single-frame item per part, sharing the assembly name", async () => {
    const layout = pickGrid(3, 2, CANVASES);
    const { output } = await run(
      "bead_bus2.skin_parts_generate",
      {
        assembly: "bus",
        prompt: "a small bus",
        style: "st-1",
        parts: [
          {
            target_slot: "bus.body",
            prompt: "body",
            frame_width: 64,
            frame_height: 32,
            anchors: ["hinge.l@0.2,0.5"],
            usage: "首页插画",
            theme: "果园",
          },
          {
            target_slot: "bus.door.l",
            prompt: "left door",
            frame_width: 16,
            frame_height: 24,
            anchors: ["hinge@0,0.5"],
            theme: "太空",
          },
          { target_slot: "bus.door.r", prompt: "right door", frame_width: 16, frame_height: 24 },
        ],
        key: { regions: "the paint" },
      },
      keyedSheet(layout.canvas.width, layout.canvas.height, layout.columns, layout.rows),
    );
    const items = output?.items ?? [];
    expect(items.map((i) => [i.attributes.target_slot, i.attributes.assembly, i.attributes.frames])).toEqual([
      ["bus.body", "bus", 1],
      ["bus.door.l", "bus", 1],
      ["bus.door.r", "bus", 1],
    ]);
    expect(items.map((i) => decodePng(i.content.bytes)).map((p) => [p.width, p.height])).toEqual([
      [64, 96],
      [16, 72],
      [16, 72],
    ]);
    expect(items[2]?.attributes.anchors).toBeUndefined();
    expect(items.map((i) => [i.attributes.usage, i.attributes.theme])).toEqual([
      ["首页插画", "果园"],
      [undefined, "太空"],
      [undefined, undefined],
    ]);
    for (const item of items) expect(validateSkinImage(item.content.bytes, item.attributes)).toEqual([]);
    expect(sections(items[1]?.report?.bytes)).toEqual(["TABLE", "生成", "切格与规整", "拆层", "锚点"]);
  });

  test("an empty part cell fails with BEAD_BUS2_GRID_UNMET; duplicate slots are refused", async () => {
    const layout = pickGrid(2, 1, CANVASES);
    const parts = [
      { target_slot: "a", prompt: "a", frame_width: 16, frame_height: 16 },
      { target_slot: "b", prompt: "b", frame_width: 16, frame_height: 16 },
    ];
    await expect(
      run(
        "bead_bus2.skin_parts_generate",
        { assembly: "x", prompt: "x", style: "st-1", parts },
        keyedSheet(layout.canvas.width, layout.canvas.height, layout.columns, layout.rows, [1]),
      ),
    ).rejects.toMatchObject({ code: "BEAD_BUS2_GRID_UNMET" });
    await expect(
      run(
        "bead_bus2.skin_parts_generate",
        { assembly: "x", prompt: "x", style: "st-1", parts: [parts[0], parts[0]] },
        new Uint8Array(),
      ),
    ).rejects.toThrow(/目标槽有重复/);
  });
});
