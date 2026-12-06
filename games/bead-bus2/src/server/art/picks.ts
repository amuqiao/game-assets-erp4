// 插画链路的挑选规则（B2-0005 §4.3）：出画有两处挑选，是普通常量；身份 `kind/key@版本` 写进报告。最终挑选已有第二种
// 规则，共用选择器升级为登记表 `pick_craft`（`pick-craft.ts`，B2-0006 §10，`profile` 与这里逐例一致）；插画链路改走它
// 另行做，届时删掉 `FINAL_PICK`。
//   链路内挑选（`CHAIN_PICK`）：回环每一步从「保留的状态 + 入围的新状态」里留前 `loop_keep` 个，链路交出的也是它们。
//   最终挑选（`FINAL_PICK`）：全部原图的全部链路交出的候选里挑一个做成画作。
// 两者分开：改最终挑选不改候选集合（凭证据重选即重放）；改链路内挑选会改回环走向，凭证据重选会重算（种子按路径推出，
// 可复现）。改规则即版本 +1。

/** 规则的身份。 */
export interface PickIdentity {
  readonly key: string;
  readonly version: number;
  readonly title: string;
}

/** 身份文本 `kind/key@版本`（报告用）。 */
export const pickRef = (kind: "chain_pick" | "final_pick", rule: PickIdentity): string =>
  `${kind}/${rule.key}@${rule.version}`;

/** 回环里一个状态的分数（链路内挑选只看这些）：未取整的画面损失、改动格数、保真分。 */
export interface ChainScore {
  readonly raw_loss: number;
  readonly changed: number;
  readonly fidelity: number;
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

/** 链路内挑选：两个状态比大小，负数表示 `a` 排前。 */
export const CHAIN_PICK = Object.freeze({
  key: "loss",
  version: 1,
  title: "损失小 → 改动少",
  compare: (a: ChainScore, b: ChainScore): number => a.raw_loss - b.raw_loss || a.changed - b.changed,
});

/** 最终挑选：在全部原图的候选里挑一个；都不可选时为 null。 */
export const FINAL_PICK = Object.freeze({
  key: "loss_fidelity",
  version: 1,
  title: "准入 → 损失小 → 保真分高 → 原图序号小 → 候选序号小",
  choose(assessments: readonly { readonly processed: readonly PickCandidate[] }[]): Choice | null {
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
});
