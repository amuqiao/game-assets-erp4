import { activation } from "../../src/server/audio/batch.ts";
import { bakePlan } from "../../src/server/bake-plan.ts";
import { levelJson, sizePreset } from "../../src/shared/index.ts";
import { beadExample } from "./support/bead.ts";
import { makeLevel } from "./support/built-level.ts";
// Job 接入测试（ADR-0027 §7）：pixel-bus 声明的每个 Job 类型经 SDK 的 runJob 夹具跑通、同输入同种子同产出、批量的计划
// 合法、每个类型（含内部子类型 level_build / level_measure）都被执行到。与 `conformance.test.ts`（出关组件合格测试，
// B2-0014 §1.1）是两回事。用例用最小尺寸与最少候选，守 unit 单例 5 秒上限。

import { encodeWav } from "@erp4/sdk/audio";
import { encodePng, pickGrid } from "@erp4/sdk/png";
import { describeJobContract } from "@erp4/sdk/testing";
import { vi } from "vitest";
import { pixelBusGame } from "../../module.ts";
import { artworkPng } from "../../src/server/art/artwork-file.ts";
import { labConvert, labPerfect, labPixelOE } from "../../src/server/art/chains/lab/convert.ts";
import { labDirect } from "../../src/server/art/chains/lab/direct.ts";
import { labBead, labSketch } from "../../src/server/art/chains/lab/image.ts";
import { labInstruct } from "../../src/server/art/chains/lab/instruct.ts";
import { drawCommands, INSTRUCT_EXAMPLE } from "../../src/server/art/chains/lab/instruct-draw.ts";
import { artLabMatrix } from "../../src/server/art/chains/lab/matrix.ts";
import { labReference } from "../../src/server/art/chains/lab/reference.ts";
import { labRefine } from "../../src/server/art/chains/lab/refine.ts";
import { labScene } from "../../src/server/art/chains/lab/scene.ts";
import { SHEET_CANVASES } from "../../src/server/skin/sheet.ts";
import { encodeStyle, STYLE_MEDIA_TYPE } from "../../src/server/style/index.ts";
import { calmBackdropGrid, outlinedSpriteGrid, pixelArtGrid, renderFakeAi } from "./chains/pixel-openai/render.ts";
import { gridSheet, keyedSheet } from "./support/grid-sheet.ts";
import { evidence } from "./support/jobs.ts";
import { artworkInput } from "./support/make.ts";
import { PIXEL_DESIGN, textsResult } from "./support/plans.ts";
import { presetGrid } from "./support/presets.ts";

/** 组图：3 格（两格皮肤图、一格界面图），按 Job 自己挑的网格画，余下的格留空。 */
const sheetLayout = pickGrid(3, 1, SHEET_CANVASES);
const sheetPng = keyedSheet(
  sheetLayout.canvas.width,
  sheetLayout.canvas.height,
  sheetLayout.columns,
  sheetLayout.rows,
  [3, 4, 5, 6, 7, 8],
);
const SHEET_ITEM = {
  item_id: "sheet-1",
  product: "asset_sheet",
  attributes: {
    label: "第 1 关的车",
    columns: sheetLayout.columns,
    rows: sheetLayout.rows,
    cells: ["skin_image:car.red", "skin_image:car.blue", "ui_image:ui.button.play"],
    anchors: ["car.red:hinge@0.1,0.5"],
    key_color: "#FF00FF",
    assembly: "cars",
  },
  // 生成必须匹配供应商画布，切分只依赖原件的网格。
  content: keyedSheet(
    sheetLayout.columns * 128,
    sheetLayout.rows * 128,
    sheetLayout.columns,
    sheetLayout.rows,
    [3, 4, 5, 6, 7, 8],
  ),
  media_type: "image/png",
};

// 合同用例用已知格图隔离可选 Python 环境，真实上游用实验室四题回放验收。
vi.mock("../../src/server/art/chains/lab/original.ts", () => ({
  runOriginal: async (method: string, cells: unknown) => ({ cells, detail: method }),
}));

const art = artworkInput("s17x18", "猫");
const sourceColors = art.attributes.colors;
if (typeof sourceColors !== "number") throw new Error("Missing fixture color count");
/** 参考图与画风的输入件。 */
const REFERENCE = {
  item_id: "ref-1",
  product: "reference_image",
  attributes: { name: "参考", width: 2, height: 2 },
  content: encodePng({ width: 2, height: 2, data: new Uint8Array(16).fill(255) }),
  media_type: "image/png",
};
/** 参考音频的输入件：1.2 秒确定的双声道 WAV。 */
const AUDIO_REFERENCE = {
  item_id: "ra-1",
  product: "audio",
  attributes: { name: "导入的音频", description: "一段导入的测试音", type: "SFX" },
  content: encodeWav({
    sampleRate: 48_000,
    channels: [0, 1].map(() => Float32Array.from({ length: 57_600 }, (_, i) => 0.3 * Math.sin(i / 8))),
  }),
  media_type: "audio/wav",
};
const STYLE_ITEM = {
  item_id: "style-1",
  product: "style",
  attributes: { name: "暖色", label: "v1", reference_count: 1 },
  content: encodeStyle({ description: "", forbidden: "", prompt_prefix: "flat" }),
  media_type: STYLE_MEDIA_TYPE,
};
/** 合成的输入件：画面大小的角色层或背景（属性只给合成读的几项）。 */
const layerInput = (
  item_id: string,
  product: string,
  grid: Parameters<typeof artworkPng>[0],
  attributes: Record<string, string>,
) => ({
  item_id,
  product,
  attributes: { size: "s38x52", ...attributes },
  content: artworkPng(grid),
  media_type: "image/png",
});
const pixelArt = encodePng(
  renderFakeAi(pixelArtGrid(24, 28, 21n), { scale: 4, jitter: 0.15, blur: 1, shift: 6, noise: 4, seed: 5n }).image,
);
// 平台子 Job `images.generate` 的替身：成功并给出证据 ev-1（证据字节在用例的 evidence 里）。
const SPRITE_PNG = encodePng(
  renderFakeAi(outlinedSpriteGrid(38, 52), { scale: 12, jitter: 0.15, blur: 1, shift: 4, noise: 2, seed: 1n }).image,
);
const BACKDROP_PNG = encodePng(
  renderFakeAi(calmBackdropGrid(), { scale: 10, jitter: 0.15, blur: 1, shift: 6, noise: 4, seed: 5n }).image,
);
const images = async () => ({ result: { evidence_id: "ev-1", model: "fake-flat" } });
// 平台子 Job `texts.generate` 的替身：给一份合格的设计（像素链路）。
const texts = async ({ callKey }: { callKey: string }) => ({
  result: textsResult(
    callKey === "concept"
      ? {
          title: "狐狸",
          subject: "fox",
          summary_zh: "小狐狸在海边冲浪。",
          concept: "fox surfing",
          action: "surfing",
          props: "surfboard",
          emotion: "happy",
          environment: "beach",
        }
      : { ...PIXEL_DESIGN, background: "fox shaped dune near the sea" },
  ),
});
const renderPng = encodePng({ width: 4, height: 3, data: new Uint8Array(4 * 3 * 4).fill(255) });
const readModelRender = async () => ({ png: renderPng, image_id: `sha256:${"a".repeat(64)}`, width: 4, height: 3 });
const renderInputs = {
  model: [
    {
      item_id: "model-1",
      product: "model_asset",
      attributes: { name: "三角形" },
      content: new Uint8Array(),
      media_type: "model/gltf-binary",
    },
  ],
};
const selectionCase = (product: string) => {
  const contract = pixelBusGame.asset_contracts?.[0]?.definition;
  const selection = contract?.selections.find((s) => s.product_id === product);
  if (!selection || !contract) throw Error("Missing skin selection fixture");
  const inputs = Object.fromEntries(
    Object.entries(selection.outputs).map(([role, key]) => {
      const slot = contract.slots.find((s) => s.name === key);
      if (!slot) throw Error("Missing skin output fixture");
      const spec = slot.spec as {
        frame_width: number;
        frame_height: number;
        frames: number;
        layers?: string[];
        alpha: boolean;
      };
      return [
        role,
        [
          {
            item_id: role,
            product: "skin_image",
            media_type: "image/png",
            content: new Uint8Array(),
            attributes: {
              ...spec,
              target_slot: slot.target ?? slot.name,
              width: spec.frame_width * spec.frames,
              height: spec.frame_height * (spec.layers?.length ?? 1),
            },
          },
        ],
      ];
    }),
  );
  return {
    name: product + "组合",
    type: "pixel_bus." + product + "_compose",
    params: { name: "外观", ...Object.fromEntries(Object.keys(selection.outputs).map((role) => [role, role])) },
    inputs,
  };
};
function exampleParams(job: (typeof pixelBusGame.jobs)[number]) {
  const first = job.examples?.[0];
  if (!first) throw Error(`Missing example for ${job.type}`);
  return first.params;
}

describeJobContract(pixelBusGame, [
  {
    name: "组图生成切分",
    type: "pixel_bus.sheet_compose",
    params: {
      image: {
        label: "组图",
        style: "art",
        prompt: "two",
        cells: [
          { target_slot: "pet.body", prompt: "pet" },
          { target_slot: "pet.ears", prompt: "ears" },
        ],
      },
    },
    stubs: {
      "pixel_bus.asset_sheet_generate": () => ({ result: { items: [{ item_id: "original" }] } }),
      "pixel_bus.asset_sheet_slice": () => ({ result: { items: [{ item_id: "body" }, { item_id: "ears" }] } }),
    },
  },

  ...(
    [
      ["fleet", "tour", "vehicle_skin"],
      ["passengers", "kitten", "passenger_skin"],
    ] as const
  ).flatMap(([craft, style, product]) => {
    const params = { style, name: "试制" };
    const plan = bakePlan({ craft, style });
    const bake = "pixel_bus." + craft + "_bake";
    const modelSeries = plan.outputs.map(({ role, width, height, layers }) => {
      const data = new Uint8Array(width * height * 4);
      const h = height / Math.max(layers.length, 1);
      const begin = role === "drive" ? Math.max(0, layers.indexOf("shade")) * h : 0;
      data.fill(255, begin * width * 4, (begin + h) * width * 4);
      data[begin * width * 4 + 3] = 0;
      return { operation: role.toUpperCase(), width, height, png: encodePng({ width, height, data }) };
    });
    return [
      { name: craft + "原图", type: bake, params, modelSeries },
      {
        name: craft + "成套制作",
        type: "pixel_bus." + craft + "_make",
        params,
        stubs: {
          [bake]: () => ({ result: { items: plan.outputs.map(({ role }) => ({ item_id: role })) } }),
          ["pixel_bus." + product + "_compose"]: () => ({ result: { items: [{ item_id: "selection" }] } }),
        },
      },
    ];
  }),

  selectionCase("vehicle_skin"),
  selectionCase("passenger_skin"),
  {
    name: "首页插画取景",
    type: "pixel_bus.home_image_focus",
    params: { derived_from_skin: ["island"], left: 1, top: 2, right: 7, bottom: 12 },
    inputs: {
      derived_from_skin: [
        {
          item_id: "island",
          product: "skin_image",
          media_type: "image/png",
          attributes: {
            usage: "首页插画",
            frames: 1,
            alpha: false,
            width: 8,
            height: 16,
            frame_width: 8,
            target_slot: "home.illustration",
          },
          content: encodePng({ width: 8, height: 16, data: new Uint8Array(8 * 16 * 4).fill(255) }),
        },
      ],
    },
  },
  {
    name: "程序动效调参制作",
    type: "pixel_bus.motion_generate",
    params: { title: "小猫扑像素", template: "cat_pixel", ink: "#ffffff", stroke: 110, speed: 90, amplitude: 100 },
  },
  {
    name: "游戏标题建模与透明原图",
    type: "pixel_bus.home_title",
    params: { text: "一起出发", width: 128, height: 64, style: "marshmallow", palette: "original" },
    readModelRender: async () => {
      const data = new Uint8Array(128 * 64 * 4);
      data.fill(255, 128 * 32 * 4 + 16, 128 * 32 * 4 + 96);
      return {
        png: encodePng({ width: 128, height: 64, data }),
        width: 128,
        height: 64,
        image_id: `sha256:${"a".repeat(64)}`,
      };
    },
  },
  {
    name: "正式渲染图转单帧界面图",
    type: "pixel_bus.model_ui",
    params: { target_slot: "home.badge", model: "model-1", render_id: "10000000-0000-4000-8000-000000000002" },
    inputs: renderInputs,
    readModelRender,
  },
  {
    name: "正式渲染图转皮肤",
    type: "pixel_bus.model_skin",
    params: { target_slot: "home.bus", model: "model-1", render_id: "10000000-0000-4000-8000-000000000001" },
    inputs: renderInputs,
    readModelRender,
  },
  // 免费、确定的出画：程序生图与程序 Q 版（B2-0016 §5、§7）。
  {
    name: "art_procedural (two candidates, pick one)",
    type: "pixel_bus.art_procedural",
    params: { size: "s38x52", candidates: 2, count: 1, seed: 7, outline_width: 0 },
  },
  ...[labBead.job, labSketch.job].map((job) => ({
    name: job.title,
    type: job.type,
    params: exampleParams(job),
    evidence: [
      evidence(
        "ev-1",
        encodePng(
          renderFakeAi(pixelArtGrid(38, 52, 21n), { scale: 4, jitter: 0.15, blur: 1, shift: 6, noise: 4, seed: 5n })
            .image,
        ),
      ),
    ],
    stubs: { "images.generate": images },
  })),
  ...[labConvert.job, labPerfect.job, labPixelOE.job].map((job) => ({
    name: job.title,
    type: job.type,
    params: { name: "原图实验", evidence: "ev-1" },
    evidence: [evidence("ev-1", artworkPng(presetGrid("s38x52")))],
  })),
  { name: labScene.job.title, type: labScene.job.type, params: exampleParams(labScene.job) },
  {
    name: labDirect.job.title,
    type: labDirect.job.type,
    params: exampleParams(labDirect.job),
    stubs: { "texts.generate": async () => ({ result: textsResult({ rows: drawCommands(INSTRUCT_EXAMPLE).rows }) }) },
  },
  {
    name: labRefine.job.title,
    type: labRefine.job.type,
    params: exampleParams(labRefine.job),
    stubs: {
      "texts.generate": async ({ callKey }) => ({
        result: textsResult(
          callKey === "drawing-0" ? INSTRUCT_EXAMPLE : { drawing: INSTRUCT_EXAMPLE, critique: "保持大轮廓" },
        ),
      }),
    },
  },
  {
    name: labReference.job.title,
    type: labReference.job.type,
    params: { ...exampleParams(labReference.job), reference: REFERENCE.item_id },
    inputs: { reference: [REFERENCE] },
    evidence: [
      evidence(
        "ev-1",
        encodePng(
          renderFakeAi(pixelArtGrid(38, 52, 21n), { scale: 4, jitter: 0.15, blur: 1, shift: 6, noise: 4, seed: 5n })
            .image,
        ),
      ),
    ],
    stubs: { "images.generate": images },
  },
  { name: labInstruct.job.title, type: labInstruct.job.type, params: exampleParams(labInstruct.job) },
  { name: artLabMatrix.title, type: artLabMatrix.type, params: exampleParams(artLabMatrix) },
  { name: "art_icon", type: "pixel_bus.art_icon", params: { size: "s17x18", motif: "ladybug", seed: 7 } },
  { name: "art_bead_import", ...beadExample() },
  { name: "art_chibi", type: "pixel_bus.art_chibi", params: { candidates: 1, count: 1, seed: 7 } },
  // 导入：原图随参数传入（一格一像素的 38×52 夹具）。
  {
    name: "art_import (one-cell-per-pixel picture)",
    type: "pixel_bus.art_import",
    params: {
      image: Buffer.from(artworkPng(presetGrid("s38x52"))).toString("base64"),
      title: "夹具",
      source: "测试夹具",
    },
  },
  {
    name: "art_import_batch (mixed sizes)",
    type: "pixel_bus.art_import_batch",
    params: {
      entries: (["s17x18", "s38x52"] as const).map((key) => ({
        image: Buffer.from(artworkPng(presetGrid(key))).toString("base64"),
        title: key,
      })),
      source: "测试夹具",
    },
  },
  {
    name: "creative card",
    type: "pixel_bus.creative_card_make",
    params: { seed: 7, brief: { subject: "fox" } },
    stubs: { "texts.generate": texts },
  },
  {
    name: "creative card batch",
    type: "pixel_bus.creative_card_make_batch",
    params: { seed: 7, brief: { subject: "fox" }, n: 2 },
    stubs: { "texts.generate": texts },
  },
  // 付费像素画链路：生图子 Job 的替身给一张仿生图（铺满的像素画 / 透明底的角色）。
  {
    name: "sprite_openai",
    type: "pixel_bus.sprite_openai",
    params: { brief: { subject: "fox" }, seed: 7 },
    // 角色件要过角色评估：给一个有闭合描边的透明底小人。
    evidence: [evidence("ev-1", SPRITE_PNG)],
    stubs: { "images.generate": images, "texts.generate": texts },
  },
  {
    name: "backdrop_procedural",
    type: "pixel_bus.backdrop_procedural",
    params: { seed: 7, theme: "clouds" },
  },
  {
    name: "backdrop_openai",
    type: "pixel_bus.backdrop_openai",
    params: { brief: { subject: "fox" }, seed: 7 },
    // 背景件要过背景评估：给一张安静的拼色背景。
    evidence: [evidence("ev-1", BACKDROP_PNG)],
    stubs: { "images.generate": images, "texts.generate": texts },
  },
  // 付费出图的批量：只跑 plan（条目参数过单张的参数解析）与第 1 条（单张）。
  {
    name: "sprite_openai_batch",
    type: "pixel_bus.sprite_openai_batch",
    params: { brief: { subject: "fox" }, seed: 7, n: 2 },
    evidence: [evidence("ev-1", SPRITE_PNG)],
    stubs: { "images.generate": images, "texts.generate": texts },
  },
  {
    name: "backdrop_openai_batch",
    type: "pixel_bus.backdrop_openai_batch",
    params: { brief: { subject: "fox" }, seed: 7, n: 2 },
    evidence: [evidence("ev-1", BACKDROP_PNG)],
    stubs: { "images.generate": images, "texts.generate": texts },
  },
  {
    name: "art_compose",
    type: "pixel_bus.art_compose",
    params: { sprite: "sp-1", backdrop: "bd-1", seed: 7 },
    inputs: {
      sprite: [layerInput("sp-1", "sprite", outlinedSpriteGrid(38, 52), { title: "a cat", framing: "full" })],
      backdrop: [layerInput("bd-1", "backdrop", calmBackdropGrid(), { title: "a room" })],
    },
  },
  {
    // 子任务（角色层、背景、合成）各有自己的用例；这里用替身给出件 id。
    name: "art_split_openai",
    type: "pixel_bus.art_split_openai",
    params: { brief: { subject: "fox" }, seed: 7 },
    stubs: {
      "texts.generate": texts,
      ...Object.fromEntries(
        ["sprite_openai", "backdrop_openai", "art_compose"].map((key) => [
          `pixel_bus.${key}`,
          async () => ({ result: { items: [{ item_id: `${key}-1`, rank: 1, recommended: true, matched: null }] } }),
        ]),
      ),
    },
  },
  {
    // 最小尺寸、一个候选、小评估上限；level_build / level_measure 子 Job 由夹具真实执行。
    name: "level_make (s17x18, one candidate)",
    type: "pixel_bus.level_make",
    coversChildren: ["pixel_bus.level_build", "pixel_bus.level_measure"],
    params: { artwork: art.item_id, spec: "starter", seed: 7, candidates: 1, config: { stop: { evaluations: 10 } } },
    inputs: { artwork: [art] },
  },
  {
    name: "level_remeasure (immutable original)",
    type: "pixel_bus.level_remeasure",
    params: { measured_from: "original", artwork: art.item_id },
    inputs: {
      artwork: [art],
      measured_from: [
        {
          item_id: "original",
          product: "level",
          content: new TextEncoder().encode(levelJson(makeLevel("s17x18"))),
          media_type: "application/json",
          sources: [{ role: "artwork", item_id: art.item_id }],
          attributes: {
            title: "复测",
            mech_level: "none",
            spec_key: "starter",
            spec_digest: "abcd1234abcd1234",
            seed: 1,
            difficulty_model: "l2",
            colors_source: sourceColors,
            seat_cap: sizePreset("s17x18").seatCap,
            spec_hit: true,
          },
        },
      ],
    },
  },
  {
    name: "levels_make",
    type: "pixel_bus.levels_make",
    params: { entries: [{ artwork: art.item_id, spec: "starter", seed: 7 }], seed: 1, candidates: 1, count: 1 },
    inputs: { artwork: [art] },
  },
  // 风格（ADR-0042 §3）：定版读两张参考；参考图生成带画风（随附输入 style.references）。
  {
    name: "style_finalize",
    type: "pixel_bus.style_finalize",
    params: { name: "暖色", label: "v1", references: [REFERENCE.item_id], prompt_prefix: "flat" },
    inputs: { references: [REFERENCE] },
  },
  ...(["generate", "conform"] as const).map((kind) => ({
    name: kind + " group",
    type: "pixel_bus.audio_" + kind + "_batch",
    params: {
      activation,
      direction_id: "toy",
      style: "清脆",
      rounds: 1,
      entries: [{ key: "sfx.board", brief: "落座", ...(kind === "conform" ? { source: "audio-1" } : {}) }],
    },
    stubs: { ["pixel_bus.audio_" + kind]: () => ({ result: { items: [{ item_id: "candidate" }] } }) },
  })),
  // 音频（ADR-0042 §7）：合成不要输入；规整读一件音频；生成买一段再规整。
  {
    name: "audio batch with two rounds",
    stubs: { "pixel_bus.audio_synthesize": ({ callKey }) => ({ result: { items: [{ item_id: callKey }] } }) },
    type: "pixel_bus.audio_batch",
    params: {
      activation,
      direction_id: "toy",
      style: "温暖",
      rounds: 2,
      entries: [{ key: "sfx.board", brief: "乘客落座", preset: "board" }],
    },
  },
  {
    name: "audio_synthesize (preset)",
    type: "pixel_bus.audio_synthesize",
    params: { target_slot: "sfx.board", preset: "board" },
  },
  {
    name: "audio_conform (sfx)",
    type: "pixel_bus.audio_conform",
    params: { target_slot: "sfx.board", category: "toys", derived_from: [AUDIO_REFERENCE.item_id] },
    inputs: { derived_from: [AUDIO_REFERENCE] },
  },
  {
    name: "audio_conform (music, trim and loop)",
    type: "pixel_bus.audio_conform",
    params: {
      type: "MUSIC",
      target_slot: "music.bgm",
      category: "music",
      derived_from: [AUDIO_REFERENCE.item_id],
      trim: { start_ms: 0, length_ms: 800 },
      loop: { crossfade_ms: 100 },
    },
    inputs: { derived_from: [AUDIO_REFERENCE] },
  },
  {
    name: "audio_generate",
    type: "pixel_bus.audio_generate",
    params: { type: "MUSIC", prompt: "calm", name: "关内音乐", description: "轻快的背景音乐" },
    stubs: {
      "audio.generate": () => ({
        result: { evidence_id: "ea-1", model: "lyria-3.5" },
        audio_evidence: [{ id: "ea-1", media_type: "audio/wav", content: AUDIO_REFERENCE.content }],
      }),
    },
  },
  {
    name: "source_artwork_generate (independent original)",
    type: "pixel_bus.source_artwork_generate",
    params: { name: "卡通原画", prompt: "a fox, flat cartoon illustration", color_hint: 24 },
    evidence: [evidence("ev-1", pixelArt)],
    stubs: { "images.generate": images },
  },
  {
    name: "source_artwork_generate_batch (two originals)",
    type: "pixel_bus.source_artwork_generate_batch",
    params: { name: "卡通原画", prompt: "a fox, flat cartoon illustration", n: 2 },
    evidence: [evidence("ev-1", pixelArt)],
    stubs: { "images.generate": images },
  },
  {
    name: "reference_image_generate (with a style)",
    type: "pixel_bus.reference_image_generate",
    params: { name: "猫", prompt: "a cat", style: STYLE_ITEM.item_id },
    inputs: { style: [STYLE_ITEM], "style.references": [REFERENCE] },
    evidence: [evidence("ev-1", pixelArt)],
    stubs: { "images.generate": images },
  },
  // 皮肤图与界面图（ADR-0042 §4）：带画风买一张网格图，切成横条或九宫格规整。
  {
    name: "skin_image_generate (2 frames)",
    type: "pixel_bus.skin_image_generate",
    params: {
      target_slot: "study.bead.body",
      prompt: "a bead",
      style: STYLE_ITEM.item_id,
      frames: 2,
      frame_width: 32,
      frame_height: 32,
    },
    inputs: { style: [STYLE_ITEM], "style.references": [REFERENCE] },
    evidence: [evidence("ev-1", gridSheet(1536, 1024, 2, 1))],
    stubs: { "images.generate": images },
  },
  {
    name: "home_image_generate (theme only)",
    type: "pixel_bus.home_image_generate",
    params: { theme: "雪山" },
    evidence: [
      evidence(
        "ev-1",
        encodePng({ width: 1024, height: 2048, data: new Uint8Array(1024 * 2048 * 3).fill(180), channels: 3 }),
      ),
    ],
    stubs: { "images.generate": images },
  },
  // 着色分层（M11 阶段 2a+）：键色模式拆成三层按行叠放，锚点换算成帧坐标；零件套一张图出三件。
  {
    name: "skin_image_generate (key mode, anchors)",
    type: "pixel_bus.skin_image_generate",
    params: {
      target_slot: "study.bead.body",
      prompt: "a bead person",
      style: STYLE_ITEM.item_id,
      frame_width: 32,
      frame_height: 32,
      key: { regions: "the body" },
      anchors: ["head@0.5,0"],
    },
    inputs: { style: [STYLE_ITEM], "style.references": [REFERENCE] },
    evidence: [evidence("ev-1", keyedSheet(1024, 1024, 1, 1))],
    stubs: { "images.generate": images },
  },
  // 组图（M11 阶段 2a++）：一张图画三格，试切写进报告；切分按产品各一个叶子 Job。
  {
    name: "asset_sheet_generate (skin and ui cells, key mode)",
    type: "pixel_bus.asset_sheet_generate",
    params: {
      label: "第 1 关的车",
      style: STYLE_ITEM.item_id,
      prompt: "toy cars seen from the front above",
      cells: [
        { target_slot: "car.red", prompt: "a small car", anchors: ["hinge@0.1,0.5"] },
        { target_slot: "car.blue", prompt: "a small van" },
        { target_product: "ui_image", target_slot: "ui.button.play", prompt: "a round play button" },
      ],
      key: { regions: "the car paint" },
      assembly: "cars",
    },
    inputs: { style: [STYLE_ITEM], "style.references": [REFERENCE] },
    evidence: [evidence("ev-1", sheetPng)],
    stubs: { "images.generate": images },
  },
  {
    name: "asset_sheet_slice (uniform frames, layers, anchors)",
    type: "pixel_bus.asset_sheet_slice",
    params: { sliced_from: SHEET_ITEM.item_id, frame: { width: 96, height: 96 } },
    inputs: { sliced_from: [SHEET_ITEM] },
  },
  {
    name: "asset_sheet_slice_ui (nine-slice)",
    type: "pixel_bus.asset_sheet_slice_ui",
    params: {
      sliced_from: SHEET_ITEM.item_id,
      targets: [
        {
          target_slot: "ui.button.play",
          frame_width: 64,
          frame_height: 32,
          slice: { top: 8, right: 8, bottom: 8, left: 8 },
        },
      ],
    },
    inputs: { sliced_from: [SHEET_ITEM] },
  },
  {
    name: "ui_image_generate (states)",
    type: "pixel_bus.ui_image_generate",
    params: {
      target_slot: "ui.button",
      prompt: "a round button",
      style: STYLE_ITEM.item_id,
      frames: 2,
      states: ["normal", "pressed"],
      frame_width: 64,
      frame_height: 32,
      slice: { top: 8, right: 8, bottom: 8, left: 8 },
    },
    inputs: { style: [STYLE_ITEM], "style.references": [REFERENCE] },
    evidence: [evidence("ev-1", gridSheet(1024, 1024, 1, 2))],
    stubs: { "images.generate": images },
  },
]);
