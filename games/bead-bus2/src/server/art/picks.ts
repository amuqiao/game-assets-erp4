// 挑选规则（B2-0005 §4.3）：出画有两处挑选，各是一张登记表（ADR-0027 §9），按名取、带版本，生成参数里点名。
//   链路内挑选（`CHAIN_PICKS`）：回环每一步从「保留的状态 + 入围的新状态」里留前 `loop_keep` 个，链路交出的也是它们。
//   最终挑选（`FINAL_PICKS`）：全部原图的全部链路交出的候选里挑一个做成画作。
// 两者分开：改最终挑选不改候选集合（凭证据重选即重放）；改链路内挑选会改回环走向，凭证据重选会重算（种子按路径推出，
// 可复现）。
import { defineRegistry, type RegistryEntry } from "@erp4/sdk";

/** 回环里一个状态的分数（链路内挑选只看这些）：未取整的画面损失、改动格数、保真分。 */
export interface ChainScore {
  readonly raw_loss: number;
  readonly changed: number;
  readonly fidelity: number;
}

/** 链路内挑选：两个状态比大小，负数表示 `a` 排前。 */
export interface ChainPick extends RegistryEntry {
  compare(a: ChainScore, b: ChainScore): number;
}

/** 选中的候选：第几张原图、它的第几个候选。 */
export interface Choice {
  readonly image: number;
  readonly candidate: number;
}

/** 最终挑选看的候选字段（`ProcessedCandidate` 的子集，结构类型免得与 pipeline 互相引用）。 */
export interface PickCandidate {
  readonly problems: readonly string[];
  readonly duplicate_of: string | null;
  readonly loss: number;
  readonly fidelity: number;
}

/** 最终挑选：在全部原图的候选里挑一个；都不可选时为 null。 */
export interface FinalPick extends RegistryEntry {
  choose(assessments: readonly { readonly processed: readonly PickCandidate[] }[]): Choice | null;
}

export const CHAIN_PICKS = defineRegistry<ChainPick>({
  kind: "chain_pick",
  title: "链路内挑选",
  entries: [
    {
      key: "loss",
      version: 1,
      title: "损失小 → 改动少",
      compare: (a, b) => a.raw_loss - b.raw_loss || a.changed - b.changed,
    },
  ],
});

export const FINAL_PICKS = defineRegistry<FinalPick>({
  kind: "final_pick",
  title: "最终挑选",
  entries: [
    {
      key: "loss_fidelity",
      version: 1,
      title: "准入 → 损失小 → 保真分高 → 原图序号小 → 候选序号小",
      choose(assessments) {
        let best: (Choice & { loss: number; fidelity: number }) | null = null;
        assessments.forEach((a, image) => {
          a.processed.forEach((c, candidate) => {
            if (c.problems.length > 0 || c.duplicate_of !== null) return;
            if (best === null || c.loss < best.loss || (c.loss === best.loss && c.fidelity > best.fidelity))
              best = { image, candidate, loss: c.loss, fidelity: c.fidelity };
          });
        });
        if (best === null) return null;
        const { image, candidate } = best as Choice;
        return { image, candidate };
      },
    },
  ],
});

export const DEFAULT_CHAIN_PICK = "loss";
export const DEFAULT_FINAL_PICK = "loss_fidelity";
