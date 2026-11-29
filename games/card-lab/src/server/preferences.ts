// Preferences (ADR-0025 §5): pure rankings of one draw's cards.
import { definePreference, type RankedCandidate } from "@erp4/sdk";
import { type Card, netPower, rankIndexes } from "../shared/index.ts";
import { cardFromInput } from "./content.ts";

function rankCards(candidates: readonly RankedCandidate[], score: (card: Card) => number): readonly number[] {
  return rankIndexes(
    candidates.map((candidate) => ({
      index: candidate.index,
      score: score(cardFromInput(`candidate ${candidate.index}`, candidate.attributes)),
    })),
  );
}

export const strongest = definePreference({
  id: "strongest",
  title: "最强优先",
  description: "按「攻击 − 费用」从高到低排序，同分保持抽取顺序。",
  rank: (candidates) => rankCards(candidates, netPower),
});

export const cheapest = definePreference({
  id: "cheapest",
  title: "最便宜优先",
  description: "按费用从低到高排序，同价保持抽取顺序。",
  rank: (candidates) => rankCards(candidates, (card) => -card.cost),
});
