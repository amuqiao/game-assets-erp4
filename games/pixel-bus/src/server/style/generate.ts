// 原始图像的共同生产步骤。只调用平台图像服务并原样落件，不参与拼豆转换和关卡准入。
import {
  choice,
  type InputItem,
  itemRef,
  type OrchestrationContext,
  REPORT_MEDIA_TYPE,
  type ReportBlock,
  z,
} from "@erp4/sdk";
import { decodePng, PNG_LIMITS } from "@erp4/sdk/png";
import { IMAGES_GENERATE } from "../art/jobs.ts";
import { conclusionTable, step } from "../art/report-parts.ts";
import { decodeStyle, type StyleContent, styledPrompt } from "./content.ts";
import {
  REFERENCE_ROLE,
  readSpecified,
  referencePlan,
  referencesTable,
  specifiedParams,
  specifiedPrompt,
} from "./specified.ts";

export const originalImageParams = {
  name: z.string().trim().min(1).max(60).meta({ title: "名称" }),
  style: itemRef("style").optional().meta({ title: "画风", description: "使用画风的参考图、提示词前缀与禁止事项" }),
  size: choice({ "1024x1024": "方图", "1536x1024": "横图", "1024x1536": "竖图" })
    .default("1024x1024")
    .meta({ title: "原图画布", description: "模型输出的像素尺寸，与拼豆格数无关" }),
  quality: choice({ low: "低（最便宜）", medium: "中", high: "高" }).default("low").meta({ title: "生图质量" }),
  background: choice({ auto: "自动", opaque: "不透明", transparent: "透明" }).default("auto").meta({ title: "背景" }),
  ...specifiedParams([REFERENCE_ROLE]),
};

type ImageParams = Omit<z.output<z.ZodObject<typeof originalImageParams>>, "size"> & { readonly size: string };
type StyledImage = { item: InputItem; content: StyleContent; references: InputItem[] } | null;
const ImagesResult = z.strictObject({ evidence_id: z.string(), model: z.string() });

async function readStyle(ctx: Pick<OrchestrationContext<unknown>, "readOptionalInput">): Promise<StyledImage> {
  const item = await ctx.readOptionalInput("style");
  if (item === null) return null;
  const references: InputItem[] = [];
  for (let i = 0; ; i += 1) {
    const reference = await ctx.readOptionalInput("style.references", i);
    if (reference === null) break;
    references.push(reference);
  }
  return { item, content: decodeStyle(item.content), references };
}

/** 提交同一平台子 Job，已买到的原图由平台证据与检查点负责复用。 */
export async function generateOriginalImage<P extends ImageParams>(
  ctx: OrchestrationContext<P>,
  params: P,
  body: string,
  maxDimension: number = PNG_LIMITS.maxDimension,
) {
  const styled = await readStyle(ctx);
  const plan = referencePlan(await readSpecified(ctx, params, [REFERENCE_ROLE]), styled?.references ?? []);
  const prompt = styledPrompt(
    styled?.content ?? null,
    [specifiedPrompt(plan.specifiedCount), body].filter(Boolean).join("\n"),
  );
  if (prompt.length > 4000)
    ctx.fail("PIXEL_BUS_REFERENCE_UNUSABLE", "生效提示词超过 4000 字符，请缩短本次描述或画风前缀与禁止事项");
  await ctx.submitChild(
    "image",
    IMAGES_GENERATE,
    {
      prompt,
      size: params.size,
      quality: params.quality,
      background: params.background,
      ...(plan.images.length === 0 ? {} : { references: plan.images.map((r) => ({ sha256: r.sha256 })) }),
    },
    { required: false },
  );
  const child = (await ctx.awaitChildren(["image"])).children.image;
  if (child === undefined) throw new Error("awaitChildren returned no outcome for image");
  if (child.state !== "SUCCEEDED")
    return ctx.fail(
      ["COST_UNKNOWN", "IMAGE_PURCHASE_HALTED"].includes(child.code)
        ? "IMAGE_PURCHASE_HALTED"
        : "PIXEL_BUS_NO_CANDIDATE",
      `生图失败（${child.code}）`,
    );
  const bought = ImagesResult.parse(child.result);
  const image = await ctx.readEvidence(bought.evidence_id);
  const { width, height } = decodePng(image.content, { max_dimension: maxDimension });
  const size = { width, height };
  const blocks: ReportBlock[] = [
    conclusionTable([
      { item: "出图", requirement: params.size, measured: `${size.width} × ${size.height}`, verdict: "通过" },
      {
        item: "画风",
        requirement: styled === null ? "不带" : `画风来源 ${styled.references.length} 件`,
        measured: styled === null ? "—" : `实际送图共 ${plan.images.length} 张（含指定参考，按内容去重）`,
        verdict: "—",
      },
    ]),
    step("生成", `模型 ${bought.model}${styled === null ? "" : `，画风「${styled.item.attributes.label}」`}`, [
      { kind: "LIST", title: "生效提示词", entries: [prompt] },
      {
        kind: "TABLE",
        title: "生图",
        columns: [
          { key: "field", label: "项" },
          { key: "value", label: "值" },
        ],
        rows: [
          { field: "模型", value: bought.model },
          { field: "尺寸", value: params.size },
          { field: "质量", value: params.quality },
          { field: "背景", value: params.background },
          {
            field: "画风",
            value:
              styled === null
                ? "—"
                : `${styled.item.attributes.name}（${styled.item.attributes.label}）${styled.item.item_id}`,
          },
        ],
      },
      ...referencesTable(plan),
      {
        kind: "IMAGES",
        title: "出图",
        images: [{ label: "出图", source: { kind: "EVIDENCE", evidence_id: bought.evidence_id } }],
      },
    ]),
  ];
  return {
    items: [
      {
        attributes: { name: params.name },
        content: { bytes: image.content, media_type: "image/png" },
        report: { bytes: new TextEncoder().encode(JSON.stringify({ blocks })), media_type: REPORT_MEDIA_TYPE },
      },
    ],
  };
}
