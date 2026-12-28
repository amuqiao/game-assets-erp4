// 关卡画作 Job 清单（B2-0016 §7）：外部成品导入、拼豆取景与三条程序画，底座在 `kit.ts`。新增一条在此注册，画幅和参考依据分别写入
// sizes.ts 和 routes.ts。画作属性 `chain` 的枚举由它加上 `RETIRED_CHAINS` 推出。

import { artProcedural, PROCEDURAL } from "../procedural/index.ts";
import { artChibi, CHIBI } from "./chibi/index.ts";
import { artIcon, ICON } from "./icon/index.ts";
import { artImport, artImportBatch, IMPORT } from "./import/index.ts";
import type { ChainInfo } from "./kit.ts";
import { artProcess, PROCESS } from "./process/index.ts";

/** 每条链路：身份与 Job（Job 接入用例在 `job-contract.test.ts`）。 */
const CHAINS = [
  { info: IMPORT, job: artImport },
  { info: PROCESS, job: artProcess },
  // 程序画免费、确定，用于自测和标定「画面结构 → 可达难度」（B2-0016 §5）。
  { info: PROCEDURAL, job: artProcedural },
  { info: CHIBI, job: artChibi },
  { info: ICON, job: artIcon },
] as const;

/** 已停止的工艺，只解释库存件的生成记录。删除在用的枚举值会冻结整类关卡画作，不能再审核或出关。 */
export const RETIRED_CHAINS = [
  { key: "art_bead_import", title: "导入拼豆成品" },
  { key: "art_compose", title: "已有素材合成" },
  { key: "art_lab_convert", title: "实验 · 原图固定网格转换" },
  { key: "art_lab_perfect", title: "实验 · PerfectPixel 网格还原" },
  { key: "art_lab_pixeloe", title: "实验 · PixelOE 轮廓缩小" },
  { key: "art_lab_reference", title: "实验 · 参考图引导拼豆" },
  { key: "art_lab_direct", title: "实验 · 文字直绘像素矩阵" },
  { key: "art_lab_refine", title: "实验 · 绘制观察修订" },
  { key: "art_lab_scene", title: "实验 · 角色配几何背景" },
  { key: "art_lab_instruct", title: "实验 · 文字绘图指令" },
  { key: "art_lab_bead", title: "实验 · 拼豆原画" },
  { key: "art_lab_sketch", title: "实验 · 平涂简笔画" },
  { key: "art_lab_matrix", title: "实验 · 原格拼豆" },
  { key: "art_pixel_openai", title: "历史整图生成" },
] as const;

export const CHAIN_INFOS: readonly ChainInfo[] = CHAINS.map((c) => c.info);
export const CHAIN_JOBS = CHAINS.map((c) => c.job);
export { type ChainCandidate, type ChainInfo, chainParams, defineLeafChain, finishChain } from "./kit.ts";
export { artImport, artImportBatch };
