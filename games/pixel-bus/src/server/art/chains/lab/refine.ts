// C3 借鉴 Self-Refine 的生成—反馈—修订。每轮反馈包含实际栅格和共用评估读数，调用平台远端文本子 Job。
// https://github.com/madaan/self-refine
import { defineJob, type ReportBlock, z } from "@erp4/sdk";
import { PALETTE } from "../../../../shared/core/palette.ts";
import { JOB_NAMESPACE } from "../../../../shared/game.ts";
import { ART_TITLE_MAX } from "../../../job-schemas.ts";
import { artworkPng } from "../../artwork-file.ts";
import { type Evaluated, inspectCandidate } from "../../candidate.ts";
import { TEXTS_GENERATE, type TextsGenerateRequest, TextsResult } from "../../jobs.ts";
import { step } from "../../report-parts.ts";
import { artSizeByKey, LAB_SIZES } from "../../sizes.ts";
import { type ChainInfo, finishSingle, sizeParam } from "../kit.ts";
import { Drawing, drawCommands } from "./instruct-draw.ts";

const info: ChainInfo = {
  key: "art_lab_refine",
  title: "实验 · 绘制观察修订",
  version: 1,
  source_kind: "generated",
};
const Revision = z.strictObject({ critique: z.string().trim().min(1).max(2400), drawing: Drawing });
interface Round {
  readonly drawing: Drawing;
  readonly inspected: Evaluated;
  readonly model: string;
  readonly request: TextsGenerateRequest;
  readonly critique: string;
}

/** 本实验独立维护初绘配方，只复用绘图解释器，避免其他实验调提示词时改变本实验。 */
export function refineInitialRequest(brief: string): TextsGenerateRequest {
  const { $schema: _dialect, ...schema } = z.toJSONSchema(Drawing);
  const size = artSizeByKey(LAB_SIZES[0]);
  return {
    messages: [
      {
        role: "system",
        content: [
          `Design a complete ${size.width}-column by ${size.height}-row bead picture with the supplied drawing schema.`,
          "Use integer coordinates, origin at the top left: x 0..37, y 0..51. background fills the canvas and shapes paint in order, later shapes cover earlier ones.",
          "RECT and ELLIPSE have inclusive upper-left x1,y1 and lower-right x2,y2. LINE connects its endpoints with a 1-cell stroke. Use no more than 128 shapes.",
          `Use ${size.colors.min} to ${Math.min(16, size.colors.max)} well-separated palette colors. Design a clear subject silhouette, continuous contrasting outline, broad layered color regions, and distinct one- or two-cell eyes. Keep the background quiet and avoid lettering.`,
          "Inspect the final cell geometry rather than describing details too fine for the grid. You may receive an actual raster and measurements later for revision. Return the full structured drawing only, never code.",
          `Palette keys, names and colors: ${JSON.stringify(PALETTE.map(({ key, title, hex }) => ({ key, title, hex })))}`,
        ].join("\n"),
      },
      { role: "user", content: brief },
    ],
    output: { kind: "JSON", name: "bead_initial_drawing", schema },
    max_output_tokens: 12_000,
    reasoning_effort: "low",
  };
}

/** 反馈来自已经绘出的色板网格和实际评估，不能拿原指令冒充观察结果。 */
export function refinementRequest(brief: string, drawing: Drawing, inspected: Evaluated): TextsGenerateRequest {
  const initial = refineInitialRequest(brief);
  const { $schema: _dialect, ...schema } = z.toJSONSchema(Revision);
  return {
    ...initial,
    messages: [
      ...initial.messages,
      {
        role: "user",
        content: [
          "Inspect the rasterized picture below against the original brief. Explain concrete silhouette, outline, layering and readability problems in critique, then return a complete revised drawing. Preserve correct details. Numeric measurements do not prove semantic quality; inspect the actual cell arrangement as well.",
          "The raster is the actual image encoded as palette keys, not a proposed plan. Row numbers begin at zero. The background is already filled, and shapes have painted in the supplied order.",
          `Previous drawing: ${JSON.stringify(drawing)}`,
          `Actual raster: ${JSON.stringify(inspected.candidate.grid)}`,
          `Admission problems: ${JSON.stringify(inspected.problems)}`,
          `Picture measurements: ${JSON.stringify({ loss: inspected.evaluation.picture.loss, values: inspected.evaluation.picture.values, target_intervals: inspected.evaluation.picture.resolved.intervals })}`,
          "Do not change canvas size, invent palette keys or return a patch. Reply with critique and the full revised drawing in the structured output.",
        ].join("\n"),
      },
    ],
    output: { kind: "JSON", name: "bead_revision", schema },
  };
}

function roundBlock(round: Round, index: number, selected: boolean): ReportBlock {
  return step(
    `第 ${index + 1} 次绘制`,
    `${selected ? "选用；" : ""}${round.inspected.problems.length === 0 ? "准入" : "未准入"}，画面损失 ${round.inspected.evaluation.picture.loss}`,
    [
      {
        kind: "IMAGES",
        title: "实际栅格",
        images: [
          {
            label: `第 ${index + 1} 次`,
            highlight: selected,
            source: {
              kind: "INLINE",
              media_type: "image/png",
              data: Buffer.from(artworkPng(round.inspected.candidate.grid)).toString("base64"),
            },
          },
        ],
      },
      {
        kind: "LIST",
        title: "模型、观察依据与完整指令",
        entries: [
          round.model,
          round.critique,
          ...round.request.messages.map((m) => m.content),
          JSON.stringify(round.drawing),
        ],
      },
    ],
  );
}

const job = defineJob({
  type: `${JOB_NAMESPACE}.${info.key}`,
  title: info.title,
  description:
    "远端文字模型先画原格图，再读取实际栅格与统一评估反馈，有限次修订。从准入轮次中选择画面损失最低的一张，完整保留每轮图与依据。",
  kind: "PRODUCTION",
  execution: "ORCHESTRATED",
  product: "artwork",
  max_items: 1,
  paid: true,
  child_types: [TEXTS_GENERATE],
  errors: ["PIXEL_BUS_WRITE_FAILED", "PIXEL_BUS_WRITE_INVALID", "PIXEL_BUS_ARTWORK_NOT_ADMITTED"],
  params: z.strictObject({
    size: sizeParam(LAB_SIZES),
    name: z.string().trim().min(1).max(ART_TITLE_MAX).meta({ title: "画作名称" }),
    brief: z.string().trim().min(1).max(1600).meta({ title: "创作要求", "x-widget": "multiline" }),
    revisions: z
      .int()
      .min(1)
      .max(3)
      .default(1)
      .meta({ title: "修订轮数", description: "初绘一次，再修订 1–3 次。每次绘制各调用一个远端文本子 Job。" }),
  }),
  steps: [
    { key: "request", title: "准备初绘或修订要求" },
    { key: "observe", title: "绘制并观察实际栅格" },
    { key: "select", title: "选择准入轮次" },
  ],
  examples: [
    {
      title: "绘制三明治并修订一次",
      params: {
        name: "笑脸三明治",
        brief: "大三角三明治居中，深棕轮廓，面包、番茄、生菜夹层清楚，两只黑眼睛，蓝天草地。",
        revisions: 1,
      },
      diagram: {
        edges: [
          { source: "step:request", target: `child:${TEXTS_GENERATE}` },
          { source: `child:${TEXTS_GENERATE}`, target: "step:observe" },
          { source: "step:observe", target: "step:select" },
        ],
      },
    },
  ],
  timeout_ms: 1_200_000,
  async run(ctx, p) {
    const rounds: Round[] = [];
    for (let index = 0; index <= p.revisions; index++) {
      const previous = rounds.at(-1);
      const request = await ctx.step("request", async () =>
        previous === undefined
          ? refineInitialRequest(p.brief)
          : refinementRequest(p.brief, previous.drawing, previous.inspected),
      );
      const callKey = `drawing-${index}`;
      await ctx.submitChild(callKey, TEXTS_GENERATE, { ...request }, { required: false });
      const child = (await ctx.awaitChildren([callKey])).children[callKey];
      if (child === undefined) throw Error(`drawing child ${callKey} is missing`);
      if (child.state !== "SUCCEEDED")
        return ctx.fail("PIXEL_BUS_WRITE_FAILED", `第 ${index + 1} 次绘图失败（${child.code}）`);
      const result = TextsResult.parse(child.result);
      const round = await ctx.step("observe", async (): Promise<Round> => {
        const parsed = (previous === undefined ? Drawing : Revision).safeParse(result.output);
        if (!parsed.success)
          return ctx.fail(
            "PIXEL_BUS_WRITE_INVALID",
            `第 ${index + 1} 次绘图格式无效：${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("；")}`,
          );
        const value = parsed.data;
        const drawing = "drawing" in value ? value.drawing : value;
        const critique = "critique" in value ? value.critique : "初次绘制，尚未修订";
        const grid = drawCommands(drawing);
        const inspected = inspectCandidate(
          { title: p.name, grid, fidelity: null, exact: true, detail: `第 ${index + 1} 次原格绘制` },
          artSizeByKey(p.size),
        );
        return { drawing, inspected, critique, model: result.model, request };
      });
      rounds.push(round);
    }
    const selected = await ctx.step("select", async () => {
      const admitted = rounds.map((r, index) => ({ index, ...r })).filter((r) => r.inspected.problems.length === 0);
      admitted.sort(
        (a, b) => a.inspected.evaluation.picture.loss - b.inspected.evaluation.picture.loss || a.index - b.index,
      );
      const best = admitted[0];
      if (best === undefined)
        return ctx.fail(
          "PIXEL_BUS_ARTWORK_NOT_ADMITTED",
          rounds.map((r, i) => `第 ${i + 1} 次：${r.inspected.problems.join("；")}`).join("\n"),
        );
      return best.index;
    });
    const best = rounds[selected];
    if (best === undefined) throw Error("selected refinement round is missing");
    return finishSingle(ctx, info, p, ctx.seed(), best.inspected.candidate, {
      before: [
        step("修订与选择", `共 ${rounds.length} 次绘制，选用第 ${selected + 1} 次`, [
          {
            kind: "LIST",
            title: "选择依据",
            entries: ["只在准入轮次中选择共用画面模型损失最低的图；损失相同保留较早轮次。语义和审美仍需人工审核。"],
          },
        ]),
        ...rounds.map((r, i) => roundBlock(r, i, i === selected)),
      ],
    });
  },
});

export const labRefine = { info, job };
