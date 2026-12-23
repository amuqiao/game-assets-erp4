import type { AudioCue, AudioWorkspace, Combination, Direction } from "../../api/queries/audio-workspace.ts";

export function candidateKeys(workspace: AudioWorkspace) {
  return workspace.directions.flatMap((direction) =>
    direction.cells.flatMap((cell) =>
      cell.items.map((item_id) => ({ key: cell.key, item_id, direction_id: direction.id })),
    ),
  );
}

/** 收藏只在明确选择的行和方向里提出建议，不改动范围外的选件。 */
export function starSuggestions(workspace: AudioWorkspace, keys: readonly string[], directionIds: readonly string[]) {
  const candidates = candidateKeys(workspace).filter(
    (c) => directionIds.includes(c.direction_id) && workspace.stars.includes(c.item_id),
  );
  return keys.map((key) => ({ key, candidates: candidates.filter((c) => c.key === key) }));
}

export function setChoice(combination: Combination, choice: Combination["choices"][number]): Combination {
  return { ...combination, choices: [...combination.choices.filter((c) => c.key !== choice.key), choice] };
}

export const combinationSnapshot = (combination: Combination) =>
  JSON.stringify({
    ...combination,
    choices: [...combination.choices].sort((a, b) => a.key.localeCompare(b.key)),
  });

export function matchesBatchDesign(
  direction: Direction,
  activation: string,
  cues: readonly AudioCue[],
  basis: { activation: string; style: string; entries: { key: string; brief: string }[] },
): boolean {
  return (
    basis.activation === activation &&
    basis.style === direction.style &&
    basis.entries.every(
      (entry) =>
        entry.brief ===
        (direction.cells.find((c) => c.key === entry.key)?.brief ??
          cues.find((c) => c.key === entry.key)?.requirements.join("，") ??
          direction.style),
    )
  );
}
