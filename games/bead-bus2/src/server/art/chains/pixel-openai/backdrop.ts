// 背景链路「OpenAI 背景」（B2-0017 §4）：一个种子一张图。按卡写的故事（模板 `images.backdrop` 只用背景）买一张无角色的
// 整幅背景，提示词锁定预设网格，还原只裁不缩（`grid.ts`），合并到颜色数；背景评估（`backdrop.ts`）合格即落成背景件。与角色层
// 同种子即同卡，配成一对。多张用批量（`batch.ts`）。首版只出 38×52。付费。
import { defineJob } from "@erp4/sdk";
import { assessBackdrop, type BackdropKey, backdropAttributes } from "../../backdrop.ts";
import type { ChainInfo } from "../kit.ts";
import { type AssetKind, assetLanding } from "./asset.ts";
import { BACKDROP_COARSE_LIMIT, GRID_NOTE_COLUMNS, gridNotes, restoreOnGrid } from "./grid.ts";
import { PAID_SHAPE, type PaidChainSpec, type PaidCommon, paidDraft, paidParams, runPaidChain } from "./orchestrate.ts";
import { sceneLabels } from "./pixel.ts";
import { aspectCrop, trimBorders } from "./restore.ts";

export const OPENAI_BACKDROP: ChainInfo = {
  key: "backdrop_openai",
  title: "OpenAI 背景",
  version: 6,
  source_kind: "generated",
};

/** 背景件名称的长度上限。 */
export const BACKDROP_TITLE_MAX = 100;

/** 背景的旋钮（单张与批量共用）。 */
export const BACKDROP_SHAPE = PAID_SHAPE;
/** 背景支持的尺寸。 */
export const BACKDROP_SIZES = ["s38x52"] as const;

const Params = paidParams(BACKDROP_SHAPE, BACKDROP_SIZES);
type P = PaidCommon;

/** 背景这种素材：读数列、评估与属性（B2-0017 §3、§4）。 */
const BACKDROP: AssetKind<BackdropKey> = {
  title: "背景",
  titleMax: BACKDROP_TITLE_MAX,
  columns: [
    { key: "hard_edges", label: "硬边占比", percent: true },
    { key: "mean_region", label: "平均区域面积", percent: false },
    { key: "noise", label: "孤立像素率", percent: true },
    { key: "fidelity", label: "保真分", percent: true },
  ],
  assess: assessBackdrop,
  attributes: backdropAttributes,
};

const spec: PaidChainSpec<P> = {
  chain: OPENAI_BACKDROP,
  landing: assetLanding(BACKDROP),
  image: "backdrop",
  background: "opaque",
  promptColors: (params) => params.colors,
  restore(image, size, _params, drafted) {
    const frame = aspectCrop(trimBorders(image), size.width, size.height);
    const r = restoreOnGrid(image, sceneLabels(image), frame, frame, size, drafted.colors, BACKDROP_COARSE_LIMIT);
    if (!r.ok) return r;
    return {
      ok: true,
      candidate: {
        grid: r.grid,
        fidelity: r.fidelity,
        detail: `还原 ${r.cols}×${r.rows}，合并 ${r.merged} 色`,
      },
      notes: gridNotes(r),
    };
  },
  noteColumns: GRID_NOTE_COLUMNS,
};

/** 抽卡与提示词的预览（工具 `art_card`），与链路的「抽卡」步骤同一份逻辑。 */
export const OPENAI_BACKDROP_DRAFT = paidDraft(Params, spec);

export const backdropOpenai = defineJob({
  type: `bead_bus2.${OPENAI_BACKDROP.key}`,
  title: OPENAI_BACKDROP.title,
  description:
    "背景（单张）：一个种子一张图。按卡写一个小故事、按故事的背景买一张无角色的整幅背景（色相多、明度近的拼色），提示词锁定 38×52 网格，还原只裁不缩并合并到颜色数；背景评估（硬边、区域、杂点、保真）合格即落成背景件。多张用批量。付费（一张 low 图约 0.006 USD）",
  kind: "PRODUCTION",
  execution: "ORCHESTRATED",
  product: "backdrop",
  max_items: 1,
  child_types: ["texts.generate", "images.generate"],
  paid: true,
  errors: [
    "BEAD_BUS2_NO_CANDIDATE",
    "BEAD_BUS2_ASSET_NOT_ADMITTED",
    "BEAD_BUS2_NO_WORDS",
    "BEAD_BUS2_WRITE_FAILED",
    "BEAD_BUS2_WRITE_INVALID",
  ],
  params: Params,
  steps: [
    { key: "draw", title: "抽卡" },
    { key: "prompt", title: "拼提示词" },
    { key: "restore", title: "还原" },
  ],
  timeout_ms: 900_000,
  run: (ctx, params) => runPaidChain(ctx, params as P, spec),
});
