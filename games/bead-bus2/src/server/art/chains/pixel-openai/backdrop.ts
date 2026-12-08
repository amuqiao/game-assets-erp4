// 背景链路「OpenAI 背景」（B2-0017 §3）：每张候选买一张无角色的整幅背景（场景与配色按子种子从 `pixel-look.json` 抽），
// 按已知格数还原成预设尺寸的网格（同 OpenAI 像素画），合并到颜色数；背景评估（`backdrop.ts`）合格的按挑选规则挑，落成
// 背景件。提示词：色相多、明度近、无花纹、无黑、物件不描边、一切至少 3 格宽——背景要退到主体后面（高反差的花纹会和
// 主体抢）。首版只出 38×52。付费。
import { defineJob, type GameContext, type ProducedItem, type ProductionOutput, type ReportBlock } from "@erp4/sdk";
import { percent } from "../../../make/report-format.ts";
import { artworkPng, PNG_MEDIA_TYPE } from "../../artwork-file.ts";
import { assessBackdrop, BACKDROP_KEYS, type BackdropAssessment, backdropAttributes } from "../../backdrop.ts";
import { PICK_CRAFTS, type PickResult, pickArtworks } from "../../pick-craft.ts";
import { reportFile } from "../../report.ts";
import { type ArtSize, artSizeByKey } from "../../sizes.ts";
import { type ChainCandidate, type ChainCommon, type ChainInfo, chainParams } from "../kit.ts";
import { type Look, pixelLook } from "./look.ts";
import { type Landing, PAID_SHAPE, type PaidChainSpec, type PaidCommon, runPaidChain } from "./orchestrate.ts";
import { restorePixelArt } from "./pixel-art.ts";

export const OPENAI_BACKDROP: ChainInfo = {
  key: "backdrop_openai",
  title: "OpenAI 背景",
  version: 1,
  source_kind: "generated",
};

/** 背景件名称（场景原文）的长度上限。 */
export const BACKDROP_TITLE_MAX = 100;

const { colors, quality } = PAID_SHAPE;
const Params = chainParams({ colors, quality }, { candidates: { min: 1, max: 4, default: 2 }, count: 1 }, ["s38x52"]);
type P = PaidCommon;

const tail = (bans: readonly string[], first: string) => `${[first, ...bans.map((b) => `no ${b}`)].join(", ")}.`;

/**
 * 背景提示词：按子种子抽的场景，没有角色；色相多、明度近——许多中等柔和色块与宽色带（5–7 种鲜艳色相，相邻区域明度
 * 接近），无花纹、无黑、物件不描边，一切至少 3 格宽。
 */
export function backdropPrompt(size: ArtSize, colors: number, look: Look, bans: readonly string[]): string {
  return [
    `Very low-resolution pixel art background for a bead puzzle game: ${look.scene}, with no characters, no people and no animals. It is a backdrop behind a character: colorful, but it never competes with the character.`,
    `The whole picture is only ${size.width} pixels wide and ${size.height} pixels tall: every pixel is a large, crisp, equal-sized square block on one grid, upscaled with nearest-neighbor. Because the picture is so small, every shape and band is at least 3 pixels wide.`,
    "The scene is broken into many medium-sized soft shapes and wide color bands (each about 4 to 10 pixels across) in five to seven different bright hues such as pink, cyan, yellow, lilac, mint and orange; neighboring areas differ in hue but are close in brightness, so the background reads as a colorful mosaic with low contrast. Objects are simple shapes without dark outlines; no black, no very dark colors, no stripes, no checks, no zigzags, no thin lines, no single scattered pixels.",
    `The main colors are ${look.scheme} plus the other bright hues, about ${colors} colors in total: no anti-aliasing, no blur, no dithering.`,
    tail(bans, "No text, no letters, no frame, no border, no watermark"),
  ].join(" ");
}

interface Judged {
  readonly candidate: ChainCandidate;
  readonly assessment: BackdropAssessment;
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/** 背景的落件：背景评估 → 挑选（只在合格的里挑）→ 报告 → 落件。都不合格以 `BEAD_BUS2_ASSET_NOT_ADMITTED` 失败。 */
export function finishBackdrop(
  ctx: Pick<GameContext<unknown>, "fail">,
  chain: ChainInfo,
  params: ChainCommon,
  seed: number,
  candidates: readonly ChainCandidate[],
  extraReport: readonly ReportBlock[] = [],
  extraAttributes: Readonly<Record<string, string>> = {},
): ProductionOutput {
  const size = artSizeByKey(params.size);
  const judged: Judged[] = candidates.map((candidate) => {
    if (candidate.fidelity === null) throw new Error("a backdrop candidate always has a fidelity");
    return { candidate, assessment: assessBackdrop(candidate.grid, size, candidate.fidelity) };
  });
  const result = pickArtworks(
    params.pick_craft,
    judged.map((j) => ({
      rows: j.candidate.grid.rows,
      admitted: j.assessment.hit,
      loss: j.assessment.loss,
      fidelity: j.candidate.fidelity,
    })),
    params.count,
  );
  const outside = (j: Judged) =>
    BACKDROP_KEYS.filter((k) => j.assessment.gaps[k] > 0)
      .map((k) => `${k} ${j.assessment.values[k]}`)
      .join("、");
  if (result.picked.length === 0)
    return ctx.fail(
      "BEAD_BUS2_ASSET_NOT_ADMITTED",
      judged
        .map((j, i) => `候选 ${i + 1}：${outside(j) === "" ? "与前面的候选相同" : `越界 ${outside(j)}`}`)
        .join("\n"),
    );
  const titleOf = (i: number) =>
    (judged[i]?.candidate.title ?? `${chain.title} #${seed}-${i + 1}`).slice(0, BACKDROP_TITLE_MAX);
  const report = reportFile({
    blocks: backdropReport(chain, params, size, seed, judged, result, outside, extraReport),
  });
  const items: ProducedItem[] = result.picked.map((index) => {
    const j = judged[index] as Judged;
    return {
      attributes: {
        ...backdropAttributes(titleOf(index), size, j.candidate.grid, j.candidate.fidelity as number),
        chain: chain.key,
        chain_version: chain.version,
        pick_craft: params.pick_craft,
        pick_craft_version: PICK_CRAFTS.get(params.pick_craft).version,
        ...extraAttributes,
      },
      content: { bytes: artworkPng(j.candidate.grid), media_type: PNG_MEDIA_TYPE },
      report,
    };
  });
  return { items };
}

function backdropReport(
  chain: ChainInfo,
  params: ChainCommon,
  size: ArtSize,
  seed: number,
  judged: readonly Judged[],
  result: PickResult,
  outside: (j: Judged) => string,
  extra: readonly ReportBlock[],
): ReportBlock[] {
  const verdict = (j: Judged, i: number) => {
    const twin = result.duplicateOf[i];
    if (twin !== null && twin !== undefined) return `同候选 ${twin + 1}`;
    if (!j.assessment.hit) return `不合格：越界 ${outside(j)}`;
    const rank = result.picked.indexOf(i);
    return rank >= 0 ? `选中（第 ${rank + 1}）` : "合格，未选";
  };
  return [
    {
      kind: "TABLE",
      title: "结论",
      columns: [
        { key: "label", label: "项" },
        { key: "value", label: "值" },
      ],
      rows: [
        { label: "链路", value: `${chain.title}（${chain.key}，版本 ${chain.version}）` },
        { label: "挑选", value: `${result.picked.length} / ${params.count} 张（候选 ${judged.length}）` },
        { label: "挑选规则", value: `${PICK_CRAFTS.get(params.pick_craft).title}（${result.rule}）` },
        { label: "尺寸", value: size.title },
        { label: "种子", value: seed },
      ],
    },
    {
      kind: "SECTION",
      title: "候选",
      summary: judged.map((j, i) => verdict(j, i).split("：")[0]).join("、"),
      blocks: [
        {
          kind: "IMAGES",
          title: "候选图",
          images: judged.map((j, i) => ({
            label: `候选 ${i + 1}`,
            caption: `${verdict(j, i)}；${j.candidate.detail}`.slice(0, 200),
            highlight: result.picked.includes(i),
            source: {
              kind: "INLINE",
              media_type: "image/png",
              data: Buffer.from(artworkPng(j.candidate.grid)).toString("base64"),
            },
          })),
        },
        {
          kind: "TABLE",
          title: "读数",
          columns: [
            { key: "n", label: "候选" },
            { key: "loss", label: "背景损失" },
            { key: "hard_edges", label: "硬边占比" },
            { key: "mean_region", label: "平均区域面积" },
            { key: "noise", label: "孤立像素率" },
            { key: "fidelity", label: "保真分" },
            { key: "verdict", label: "判定" },
          ],
          rows: judged.map((j, i) => ({
            n: i + 1,
            loss: round2(j.assessment.loss),
            hard_edges: percent(j.assessment.values.hard_edges),
            mean_region: j.assessment.values.mean_region,
            noise: percent(j.assessment.values.noise),
            fidelity: percent(j.assessment.values.fidelity),
            verdict: verdict(j, i),
          })),
        },
      ],
    },
    ...extra,
  ];
}

const pct = (v: number) => `${Math.round(v * 1000) / 10}%`;

const BACKDROP_LANDING: Landing = {
  drawsSubject: false,
  notAdmitted: "BEAD_BUS2_ASSET_NOT_ADMITTED",
  finish: finishBackdrop,
};

const spec: PaidChainSpec<P> = {
  chain: OPENAI_BACKDROP,
  landing: BACKDROP_LANDING,
  images: (_subject, size, params, bans, seed) => [
    { role: "backdrop", prompt: backdropPrompt(size, params.colors, pixelLook(seed), bans), background: "opaque" },
  ],
  restore(images, size, params, seed) {
    const image = images.backdrop;
    if (image === undefined) throw new Error("restore needs the backdrop image");
    const look = pixelLook(seed);
    const r = restorePixelArt(image, size, params);
    return {
      ok: true,
      candidate: {
        grid: r.tidied.grid,
        fidelity: Math.round(r.fidelity * 1000) / 1000,
        detail: `格内杂色 ${pct(r.restored.impurity)}，合并 ${r.tidied.merged} 色`,
        title: look.scene,
      },
      notes: {
        scene: look.scene,
        scheme: look.scheme,
        impurity: pct(r.restored.impurity),
        drawn: r.drawn === null ? "—" : r.drawn,
        merged: r.tidied.merged,
      },
    };
  },
  noteColumns: [
    { key: "scene", label: "场景" },
    { key: "scheme", label: "配色" },
    { key: "impurity", label: "格内杂色率" },
    { key: "drawn", label: "模型画的列数（估）" },
    { key: "merged", label: "合并色数" },
  ],
};

export const backdropOpenai = defineJob({
  type: `bead_bus2.${OPENAI_BACKDROP.key}`,
  title: OPENAI_BACKDROP.title,
  description:
    "每张候选买一张无角色的整幅背景（场景与配色按种子抽，色相多、明度近的拼色），按已知格数还原成 38×52 网格并合并到颜色数；背景评估（硬边、区域、杂点、保真）合格的按挑选规则挑，落成背景件。付费（每张候选一张 low 图约 0.006 USD）",
  kind: "PRODUCTION",
  execution: "ORCHESTRATED",
  product: "backdrop",
  max_items: 4,
  child_types: ["images.generate"],
  paid: true,
  errors: ["BEAD_BUS2_NO_CANDIDATE", "BEAD_BUS2_ASSET_NOT_ADMITTED"],
  params: Params,
  steps: [
    { key: "draw", title: "定提示词" },
    { key: "restore", title: "还原" },
  ],
  timeout_ms: 600_000,
  run: (ctx, params) => runPaidChain(ctx, params as P, spec),
});
