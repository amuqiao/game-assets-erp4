// 出图的偏好（ADR-0025 §1、§5，B2-0017 §4）：批量给前几张打推荐时怎么排。读的是落件时记的属性（损失与保真分），
// 不另算：损失小在前，同损失保真分高在前，再同就保持条目顺序。属性缺失或不是数说明落件违约，直接报错。
import { definePreference, type RankedCandidate } from "@erp4/sdk";

function numberAt(candidate: RankedCandidate, name: string): number {
  const value = candidate.attributes[name];
  if (typeof value !== "number") throw new Error(`candidate ${candidate.index} has no number attribute ${name}`);
  return value;
}

/** 按 `loss` 升序、`fidelity` 降序、条目顺序排。 */
function byLoss(loss: string) {
  return (candidates: readonly RankedCandidate[]): readonly number[] =>
    [...candidates]
      .map((c) => ({ index: c.index, loss: numberAt(c, loss), fidelity: numberAt(c, "fidelity") }))
      .sort((a, b) => a.loss - b.loss || b.fidelity - a.fidelity || a.index - b.index)
      .map((c) => c.index);
}

export const PICTURE_LOSS = definePreference({
  id: "picture_loss",
  title: "画面损失小优先",
  description: "画作按画面损失从小到大排，同损失保真分高的在前，再同保持条目顺序。",
  rank: byLoss("picture_loss"),
});

export const SPRITE_LOSS = definePreference({
  id: "sprite_loss",
  title: "角色损失小优先",
  description: "角色件按角色损失从小到大排，同损失保真分高的在前，再同保持条目顺序。",
  rank: byLoss("sprite_loss"),
});

export const BACKDROP_LOSS = definePreference({
  id: "backdrop_loss",
  title: "背景损失小优先",
  description: "背景件按背景损失从小到大排，同损失保真分高的在前，再同保持条目顺序。",
  rank: byLoss("backdrop_loss"),
});

export const ART_PREFERENCES = [PICTURE_LOSS, SPRITE_LOSS, BACKDROP_LOSS] as const;
