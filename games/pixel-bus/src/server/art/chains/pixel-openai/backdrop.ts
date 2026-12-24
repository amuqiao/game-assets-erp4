// 背景链路「OpenAI 背景」（B2-0017 §4）：一个种子一张图。按卡写的故事（模板 `images.backdrop` 只用背景）买一张无角色的
// 整幅背景，提示词锁定预设网格，按实测格距裁切或双密度合读（`grid.ts`），合并到颜色数；背景评估（`backdrop.ts`）合格即落成背景件。与角色层
// 同种子即同卡，配成一对。多张用批量（`batch.ts`）。首版只出 38×52。付费。
import { assessBackdrop, BACKDROP_MODEL, type BackdropKey, backdropAttributes } from "../../backdrop.ts";
import { BACKDROP_LOSS } from "../../preferences.ts";
import { ART_CRAFT_SIZES } from "../../sizes.ts";
import type { ChainInfo } from "../kit.ts";
import { type AssetKind, assetLanding } from "./asset.ts";
import { BACKDROP_COARSE_LIMIT, GRID_NOTE_COLUMNS, gridNotes, restoredDetail, restoreOnGrid } from "./grid.ts";
import { definePaidChain, PAID_SHAPE, type PaidChainSpec, type PaidCommon } from "./orchestrate.ts";
import { sceneLabels } from "./pixel.ts";
import { aspectCrop, trimBorders } from "./restore.ts";

export const OPENAI_BACKDROP: ChainInfo = {
  key: "backdrop_openai",
  title: "OpenAI 背景",
  version: 8,
  source_kind: "generated",
};

/** 背景件名称的长度上限。 */
export const BACKDROP_TITLE_MAX = 100;

/** 背景的旋钮（单张与批量共用）。 */
export const BACKDROP_SHAPE = PAID_SHAPE;
/** 背景支持的尺寸。 */
export const BACKDROP_SIZES = ART_CRAFT_SIZES.backdrop_openai;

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
  model: BACKDROP_MODEL,
  assess: assessBackdrop,
  attributes: backdropAttributes,
};

export const BACKDROP_LANDING = assetLanding("backdrop", BACKDROP);
const spec: PaidChainSpec<P> = {
  chain: OPENAI_BACKDROP,
  description:
    "背景（单张）：一个种子一张图。按卡写一个小故事、按故事的背景买一张无角色的整幅背景（色相多、明度近的拼色），提示词锁定 38×52 网格，按实测格距裁切或双密度合读并合并到颜色数；背景评估（硬边、区域、杂点、保真）合格即落成背景件。多张用批量。付费（一张 low 图约 0.006 USD）",
  shape: BACKDROP_SHAPE,
  sizes: BACKDROP_SIZES,
  landing: BACKDROP_LANDING,
  preference: BACKDROP_LOSS.id,
  what: "背景件",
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
        detail: restoredDetail(r, size),
      },
      notes: gridNotes(r),
    };
  },
  noteColumns: GRID_NOTE_COLUMNS,
};

/** 单张 Job、批量 Job 与抽卡预览（`definePaidChain`）。 */
export const BACKDROP_CHAIN = definePaidChain(spec);
export const backdropOpenai = BACKDROP_CHAIN.job;
