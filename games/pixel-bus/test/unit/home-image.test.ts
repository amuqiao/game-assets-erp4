import { createHash } from "node:crypto";
import { ReportDocumentSchema, z } from "@erp4/sdk";
import { decodePng, encodePng } from "@erp4/sdk/png";
import { type ChildCall, runProduction, type TestInputItem } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { pixelBusGame } from "../../module.ts";
import { HomeImageGenerateParams, homeImagePrompt } from "../../src/server/skin/home.ts";
import { homeImageGenerate, SKIN_JOBS, validateSkinImage } from "../../src/server/skin/index.ts";
import { encodeStyle, STYLE_MEDIA_TYPE } from "../../src/server/style/content.ts";

const solid = (width: number, height: number) =>
  encodePng({ width, height, data: new Uint8Array(width * height * 4).fill(255) });
const PNG = solid(1024, 2048);
const REFERENCE: TestInputItem = {
  item_id: "reference-1",
  product: "reference_image",
  attributes: { production_usage: "production", name: "构图参考" },
  media_type: "image/png",
  content: solid(2, 2),
};
const SKIN: TestInputItem = {
  ...REFERENCE,
  item_id: "skin-1",
  product: "skin_image",
  attributes: { production_usage: "production", target_slot: "scene.reference", frames: 1, frame_width: 3 },
  content: solid(3, 2),
};
const STYLE: TestInputItem = {
  item_id: "style-1",
  product: "style",
  attributes: { production_usage: "production", name: "柔光", label: "v1" },
  media_type: STYLE_MEDIA_TYPE,
  content: encodeStyle({ description: "", prompt_prefix: "soft toy world", forbidden: "harsh shadows" }),
};

function run(params: Record<string, unknown>, inputs: Record<string, TestInputItem[]> = {}, failure?: string) {
  const calls: ChildCall[] = [];
  return {
    calls,
    done: runProduction(pixelBusGame, homeImageGenerate.type, params, {
      inputs,
      stubs: {
        "images.generate": (call) => {
          calls.push(call);
          return failure === undefined
            ? {
                result: { evidence_id: "home-evidence", model: "fake-home" },
                evidence: [{ id: "home-evidence", media_type: "image/png", content: PNG }],
              }
            : { failed: failure, retryable: false };
        },
      },
    }),
  };
}

const imageParams = (calls: ChildCall[]) =>
  z
    .object({
      prompt: z.string(),
      size: z.string(),
      quality: z.string(),
      background: z.string(),
      references: z.array(z.object({ sha256: z.string() })).optional(),
    })
    .parse(calls[0]?.params);

describe("home image input and composition", () => {
  test("theme is the only required field, is trimmed and remains freely named", () => {
    expect(HomeImageGenerateParams.parse({ theme: "  月下果园  " }).theme).toBe("月下果园");
    expect(HomeImageGenerateParams.safeParse({ theme: "自".repeat(80) }).success).toBe(true);
    const required = z.toJSONSchema(HomeImageGenerateParams, { io: "input" }).required;
    expect(required).toEqual(["theme"]);
    expect(HomeImageGenerateParams.parse({ theme: "地心邮局" }).target_slot).toBe("home.illustration");
  });

  test("creative examples are valid inputs, never implicit defaults or prompt text", () => {
    const { properties } = z.toJSONSchema(HomeImageGenerateParams, { io: "input" });
    const params = HomeImageGenerateParams.parse({ theme: "云端邮局" });
    const prompt = homeImagePrompt(params);
    for (const key of ["theme", "artwork", "direction"] as const) {
      const field = z
        .object({ description: z.string().min(1), examples: z.array(z.string().trim().min(1)).min(1) })
        .parse(properties?.[key]);
      expect(properties?.[key]).not.toHaveProperty("default");
      for (const sample of field.examples) {
        expect(HomeImageGenerateParams.parse({ ...params, [key]: sample })[key]).toBe(sample);
        expect(prompt).not.toContain(sample);
      }
    }
    expect(params).not.toHaveProperty("artwork");
    expect(params).not.toHaveProperty("direction");
  });

  test.each([
    {},
    { theme: "" },
    { theme: " \t\n " },
    { theme: "自".repeat(81) },
    { theme: 1 },
    { theme: null },
    { theme: "湖泊", prompt: "override" },
    { theme: "湖泊", alpha: true },
    { theme: "湖泊", frames: 2 },
    { theme: "湖泊", frame_width: 100 },
    { theme: "湖泊", unknown_field: "角色" },
    { theme: "湖泊", quality: "ultra" },
    { theme: "湖泊", style: null },
    { theme: "湖泊", target_slot: "bad slot" },
    { theme: "湖泊", artwork: "   " },
    { theme: "湖泊", artwork: "画".repeat(401) },
    { theme: "湖泊", direction: null },
    { theme: "湖泊", direction: "创".repeat(401) },
    { theme: "湖泊", derived_from_reference: [] },
    { theme: "湖泊", derived_from_reference: ["same", "same"] },
    { theme: "湖泊", derived_from_reference: ["a", "b"], derived_from_skin: ["c"] },
  ])("rejects invalid or undeclared input before buying: %j", async (params) => {
    expect(HomeImageGenerateParams.safeParse(params).success).toBe(false);
    const result = run(params);
    await expect(result.done).rejects.toBeDefined();
    expect(result.calls).toEqual([]);
  });

  test.each(["雪山", "湖泊", "深海", "雪山下的深海邮局", "晴日公路", "地心邮局", "lake in space"])(
    "uses the same creative rules for any theme: %s",
    (theme) => {
      const prompt = homeImagePrompt(HomeImageGenerateParams.parse({ theme }));
      const baseline = homeImagePrompt(HomeImageGenerateParams.parse({ theme: "自由旅行" }));
      expect(prompt).toContain(theme);
      expect(prompt.replaceAll(theme, "THEME")).toBe(baseline.replaceAll("自由旅行", "THEME"));
    },
  );

  test("theme-only requests carry the shared art direction and portrait composition", () => {
    const prompt = homeImagePrompt(HomeImageGenerateParams.parse({ theme: "地心邮局" }));
    for (const required of [
      "动画电影",
      "哑光",
      "简洁大色面",
      "两大主体",
      "方形彩色色块",
      "只有窗内的画用像素风",
      "车头朝左",
      "立体彩色方块乘客与一只可爱旅伴",
      "中上部",
      "画芯宽约占画面一半",
      "中下部",
      "车头和车尾",
      "主体约占全图70%的宽、46%的高",
      "横向15%至85%、纵向19%至65%",
      "顶部约19%",
      "底部约35%",
      "左右各约15%",
      "不画留白块、示意框、参考线、坐标或百分比",
      "左右留可裁切的环境空间",
      "依主题自由创作",
      "禁止文字",
    ])
      expect(prompt).toContain(required);
    expect(prompt).not.toContain("补充创意：");
  });

  test("artwork is independent from the scene theme and direction supplements it", () => {
    const prompt = homeImagePrompt(
      HomeImageGenerateParams.parse({ theme: "雪山", artwork: "  草莓蛋糕  ", direction: "黄昏暖光" }),
    );
    expect(prompt).toContain("主题：雪山");
    expect(prompt).toContain("窗口内像素画独立内容：\n草莓蛋糕\n");
    expect(prompt).toContain("不是要写出的文字");
    expect(prompt).toContain("补充创意：\n黄昏暖光\n");
  });

  test("custom artwork and direction keep their details within the shared composition", () => {
    const artwork = "小奶牛举起向日葵。";
    const direction = "  雪山中的悬浮小巴，在圆形画窗前停靠。  ";
    const prompt = homeImagePrompt(HomeImageGenerateParams.parse({ theme: "雪山", artwork, direction }));
    expect(prompt).toContain(`窗口内像素画独立内容：\n${artwork}\n`);
    expect(prompt).toContain(`补充创意：\n${direction.trim()}\n`);
    expect(prompt).toContain("造型采用补充创意");
    expect(prompt).toContain("补充创意和参考图均不覆盖这些构图要求");
    expect(prompt).not.toContain("以补充创意为准");
    expect(prompt).not.toContain("依主题自由创作像素画内容");
    expect(prompt).not.toContain("履带巴士");
    expect(prompt).not.toMatch(/[。！？][。！？]/);
  });

  test("reference field descriptions describe inspiration rather than copying", () => {
    const schema = z.toJSONSchema(HomeImageGenerateParams, { io: "input" });
    for (const role of ["derived_from_reference", "derived_from_skin"]) {
      expect(schema.properties?.[role]).toMatchObject({ description: expect.stringContaining("仅启发") });
      expect(schema.properties?.[role]).not.toMatchObject({ description: expect.stringContaining("照着它派生") });
    }
  });
});

describe("home image production", () => {
  test.each([false, true])(
    "keeps one face per passenger in the purchased prompt with references=%s",
    async (referenced) => {
      const params = referenced
        ? {
            theme: "海岛午后",
            artwork: "戴潜水镜的海獭抱着珍珠仰泳",
            direction: "方块乘客斜侧身看海鸥，保留帽子",
            style: STYLE.item_id,
            derived_from_skin: [SKIN.item_id],
          }
        : { theme: "海岛午后" };
      const inputs = referenced ? { style: [STYLE], derived_from_skin: [SKIN] } : {};
      const { calls, done } = run(params, inputs);
      const { output } = await done;
      expect(calls).toHaveLength(1);
      expect(imageParams(calls).size).toBe("1024x2048");
      expect(output.items[0]?.content.bytes).toEqual(PNG);
      const prompt = imageParams(calls).prompt;
      for (const rule of [
        "每名立体方块乘客的头只有一张脸",
        "一对眼睛和一张嘴集中在同一个正面",
        "侧面、背面和顶面不画五官",
        "不在相邻面重复、镜像或跨棱再画脸",
        "参考图中同头多脸必须纠正",
        "横向15%至85%、纵向19%至65%",
        "帽子、耳朵和尾巴也收在主体范围内",
      ])
        expect(prompt).toContain(rule);
      const report = new TextDecoder().decode(output.items[0]?.report?.bytes);
      expect(JSON.stringify(JSON.parse(report))).toContain(prompt.replaceAll("\n", "\\n"));
      if (referenced) {
        expect(prompt).toContain(params.artwork);
        expect(prompt).toContain(params.direction);
        expect(prompt).toContain("soft toy world");
        expect(prompt).toContain("参考图中的近景、大车和贴边构图须重新安排");
        expect(prompt).toContain("遵循本次主体范围与环境余量");
        expect(imageParams(calls).references).toHaveLength(1);
      }
    },
  );

  test("registers after free-form generation and buys once to produce one opaque portrait skin image", async () => {
    const types = SKIN_JOBS.map((job) => job.type);
    expect(types.indexOf(homeImageGenerate.type)).toBe(types.indexOf("pixel_bus.skin_image_generate") + 1);
    expect(homeImageGenerate).toMatchObject({ kind: "PRODUCTION", product: "skin_image", max_items: 1 });
    const { calls, done } = run({ theme: "  月下果园  ", quality: "high" });
    const result = await done;
    expect(calls).toHaveLength(1);
    expect(imageParams(calls)).toMatchObject({ size: "1024x2048", background: "opaque", quality: "high" });
    expect(imageParams(calls).references).toBeUndefined();
    expect(result.submitted.map((child) => child.type)).toEqual(["images.generate"]);
    expect(result.output.items).toHaveLength(1);
    const item = result.output.items[0];
    expect(item?.attributes).toEqual({
      production_usage: "production",
      target_slot: "home.illustration",
      frames: 1,
      frame_width: 1024,
      usage: "首页插画",
      theme: "月下果园",
    });
    const image = decodePng(item?.content.bytes ?? new Uint8Array());
    expect([image.width, image.height]).toEqual([1024, 2048]);
    expect(validateSkinImage(item?.content.bytes ?? new Uint8Array(), item?.attributes ?? {})).toEqual([]);
    expect(item?.content.bytes).toEqual(PNG);
    const report = ReportDocumentSchema.parse(JSON.parse(new TextDecoder().decode(item?.report?.bytes)));
    expect(JSON.stringify(report)).toContain(imageParams(calls).prompt.replaceAll("\n", "\\n"));
    expect(JSON.stringify(report)).toContain("fake-home");
  });

  test("reads both reference roles and style, sends each digest once, and reports actual references", async () => {
    const { calls, done } = run(
      {
        theme: "湖泊",
        target_slot: "home.alternate",
        style: STYLE.item_id,
        derived_from_reference: [REFERENCE.item_id],
        derived_from_skin: [SKIN.item_id],
      },
      {
        style: [STYLE],
        "style.references": [REFERENCE],
        derived_from_reference: [REFERENCE],
        derived_from_skin: [SKIN],
      },
    );
    const { output } = await done;
    const request = imageParams(calls);
    expect(request.references).toEqual(
      [REFERENCE, SKIN].map((item) => ({ sha256: createHash("sha256").update(item.content).digest("hex") })),
    );
    expect(request.prompt).toContain("前2张为指定参考，仅启发");
    expect(request.prompt).toContain("soft toy world");
    expect(request.prompt).toContain("整体色彩、材质与光影采用指定画风");
    expect(request.prompt).not.toContain("默认采用动画电影");
    expect(request.prompt).toContain("Avoid: harsh shadows");
    expect(request.prompt).not.toContain("the exact subject to derive from");
    expect(output.items[0]?.attributes.target_slot).toBe("home.alternate");
    const report = new TextDecoder().decode(output.items[0]?.report?.bytes);
    for (const item of [STYLE, REFERENCE, SKIN]) expect(report).toContain(item.item_id);
    const table = ReportDocumentSchema.parse(JSON.parse(report))
      .blocks.flatMap((block) => (block.kind === "SECTION" ? block.blocks : []))
      .find((block) => block.kind === "TABLE" && block.title === "交给模型的参考");
    expect(table).toMatchObject({
      rows: [
        { order: 1, item: REFERENCE.item_id, use: expect.stringMatching(/指定参考.*画风参考/) },
        { order: 2, item: SKIN.item_id, use: "指定参考（派生自）" },
      ],
    });
  });

  test("distinct IDs with identical content do not move the first style image into the subject group", async () => {
    const duplicate = { ...SKIN, content: REFERENCE.content };
    const { calls, done } = run(
      {
        theme: "湖泊",
        style: STYLE.item_id,
        derived_from_reference: [REFERENCE.item_id],
        derived_from_skin: [SKIN.item_id],
      },
      {
        style: [STYLE],
        "style.references": [{ ...REFERENCE, item_id: "style-ref", content: solid(4, 4) }],
        derived_from_reference: [REFERENCE],
        derived_from_skin: [duplicate],
      },
    );
    const { output } = await done;
    const request = imageParams(calls);
    expect(request.references).toHaveLength(2);
    expect(request.prompt).toContain("前1张为指定参考");
    const report = new TextDecoder().decode(output.items[0]?.report?.bytes);
    for (const id of [REFERENCE.item_id, SKIN.item_id, "style-ref"]) expect(report).toContain(id);
  });

  test("maximum creative input and style stay within the final 4000-character model limit", async () => {
    const style = {
      ...STYLE,
      content: encodeStyle({ description: "", prompt_prefix: "p".repeat(1000), forbidden: "f".repeat(1000) }),
    };
    const params = {
      theme: "主".repeat(80),
      artwork: "画".repeat(400),
      direction: "创".repeat(400),
      style: STYLE.item_id,
      derived_from_reference: [REFERENCE.item_id],
    };
    expect(homeImagePrompt(HomeImageGenerateParams.parse(params)).length).toBeGreaterThan(1000);
    const { calls, done } = run(params, { style: [style], derived_from_reference: [REFERENCE] });
    await done;
    expect(imageParams(calls).prompt.length).toBeLessThanOrEqual(4000);
  });

  test.each([
    { style: "missing" },
    { style: "" },
    { derived_from_reference: ["missing"] },
    { derived_from_skin: ["missing"] },
  ])("explicit missing sources fail before buying: %j", async (extra) => {
    const { calls, done } = run({ theme: "深海", ...extra });
    await expect(done).rejects.toMatchObject({ code: "JOB_INPUT_MISSING" });
    expect(calls).toEqual([]);
  });

  test("layered art is rejected as reference before buying", async () => {
    const { calls, done } = run(
      { theme: "雪山", derived_from_skin: [SKIN.item_id] },
      {
        derived_from_skin: [
          { ...SKIN, attributes: { production_usage: "production", ...SKIN.attributes, layers: ["detail"] } },
        ],
      },
    );
    await expect(done).rejects.toMatchObject({ code: "PIXEL_BUS_REFERENCE_UNUSABLE" });
    expect(calls).toEqual([]);
  });

  test.each([
    ["IMAGE_PROVIDER_UNAVAILABLE", "PIXEL_BUS_NO_CANDIDATE"],
    ["COST_UNKNOWN", "IMAGE_PURCHASE_HALTED"],
  ])("purchase failure %s fails without another purchase", async (failure, code) => {
    const { calls, done } = run({ theme: "雪山" }, {}, failure);
    await expect(done).rejects.toMatchObject({ code });
    expect(calls).toHaveLength(1);
  });
});
