// 背景链路「OpenAI 背景」（B2-0017 §4）：一个种子一张图。按卡写的设计（模板 `images.backdrop` 只用背景）买一张无角色的
// 整幅背景，提示词锁定预设网格，按实测格距裁切或双密度合读（`grid.ts`），合并到颜色数；背景评估（`backdrop.ts`）合格即落成背景件。与角色层
// 可通过分层任务共用联合设计。多张用批量（`batch.ts`）。支持全部登记画幅。付费。
import { assessBackdrop, BACKDROP_MODEL, type BackdropKey, backdropAttributes } from "../../backdrop.ts";
import { BACKDROP_LOSS } from "../../preferences.ts";
import { ART_CRAFT_SIZES } from "../../sizes.ts";
import type { ChainInfo } from "../kit.ts";
import { type AssetKind, assetLanding } from "./asset.ts";
import { RECIPES } from "./direction.ts";
import { BACKDROP_COARSE_LIMIT, GRID_NOTE_COLUMNS, gridNotes, restoredDetail, restoreOnGrid } from "./grid.ts";
import { definePaidChain, PAID_SHAPE, type PaidChainSpec, type PaidCommon } from "./orchestrate.ts";
import { sceneLabels, tidy } from "./pixel.ts";
import { aspectCrop, cellAgreement, restoreGrid, trimBorders } from "./restore.ts";

export const OPENAI_BACKDROP: ChainInfo = {
  key: "backdrop_openai",
  title: "AI 背景生成",
  version: 12,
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
  description: "生成不含角色的完整场景，用于与画作角色合成。",
  shape: BACKDROP_SHAPE,
  sizes: BACKDROP_SIZES,
  landing: BACKDROP_LANDING,
  preference: BACKDROP_LOSS.id,
  what: "背景件",
  image: "backdrop",
  restore(image, size, _params, drafted) {
    const frame = aspectCrop(trimBorders(image), size.width, size.height);
    // 小背景只有数个宽色块，不含足够的周期边。直接在目标网格取样，读数与方法写入报告。
    if (RECIPES[size.key].compact) {
      const restored = restoreGrid(image, sceneLabels(image), frame, size.width, size.height);
      const merged = tidy(restored.grid, drafted.colors);
      return {
        ok: true,
        candidate: {
          grid: merged.grid,
          fidelity: cellAgreement(restored, merged.grid, merged.recolor),
          detail: `小背景按目标 ${size.width}×${size.height} 网格取样，合并 ${merged.merged} 色`,
        },
        notes: {
          period: "目标网格取样（不测格距）",
          cells: `${size.width}×${size.height}`,
          kept: "100%",
          impurity: `${Math.round(restored.impurity * 1000) / 10}%`,
          merged: merged.merged,
        },
      };
    }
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
