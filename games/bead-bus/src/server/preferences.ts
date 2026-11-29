// Preference (ADR-0025 §5): levels ranked by their rank attribute, best (1) first; a missing rank sorts last.
import { definePreference } from "@erp4/sdk";

export const ranked = definePreference({
  id: "ranked",
  title: "名次优先",
  description: "按关卡的名次从小到大排序（1 最好），同名次保持原顺序。",
  rank: (candidates) =>
    [...candidates]
      .sort((a, b) => rankOf(a.attributes.rank) - rankOf(b.attributes.rank) || a.index - b.index)
      .map((candidate) => candidate.index),
});

function rankOf(value: unknown): number {
  return typeof value === "number" ? value : Number.MAX_SAFE_INTEGER;
}
