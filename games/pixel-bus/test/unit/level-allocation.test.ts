import type { AllocationCandidate, AllocationInput } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { allocateLevels } from "../../src/server/allocation.ts";
import { LEVEL_SLOT_SPEC, LevelSlotSpec } from "../../src/server/products/level-slot-spec.ts";

const candidate = (id: string, source: string, usage = "production"): AllocationCandidate => ({
  item_id: id,
  source_item_id: source,
  product: "level",
  attributes: { usage },
  grade: "UNGRADED",
  recommended: false,
  created_at: "2026-01-01T00:00:00Z",
});
const slot = (id: string, ids: string[], occupied?: string): AllocationInput["slots"][number] => ({
  slot_id: id,
  name: id,
  conditions: [],
  candidate_ids: ids,
  cells: [{ cell_id: id, product: "level", item_id: occupied ?? null, target: occupied === undefined }],
});
const input = (slots: AllocationInput["slots"], candidates: AllocationCandidate[]): AllocationInput => ({
  mode: "EMPTY_ONLY",
  slots,
  candidates,
});

describe("level allocation by slot requirements", () => {
  test("reassigns a flexible cell so a stricter cell can use its only matching artwork", () => {
    const result = allocateLevels(
      input(
        [slot("flexible", ["a-short", "b-long"]), slot("strict", ["a-hard"])],
        [candidate("a-short", "art-a"), candidate("b-long", "art-b"), candidate("a-hard", "art-a")],
      ),
    );
    expect(result.assignments).toEqual([
      { cell_id: "flexible", item_id: "b-long", empty_reason: null },
      { cell_id: "strict", item_id: "a-hard", empty_reason: null },
    ]);
  });

  test("different versions of one artwork never fill two cells and shortages remain explicit", () => {
    const result = allocateLevels(
      input(
        [slot("one", ["a1"]), slot("two", ["a2"]), slot("empty", [])],
        [candidate("a1", "art-a"), candidate("a2", "art-a")],
      ),
    );
    expect(result.assignments.filter((a) => a.item_id !== null)).toHaveLength(1);
    expect(result.assignments[1]?.empty_reason?.code).toBe("LEVEL_ARTWORK_EXHAUSTED");
    expect(result.assignments[2]?.empty_reason?.code).toBe("LEVEL_CONDITIONS_UNMET");
  });

  test("only production levels are allocated, also to a slot without conditions", () => {
    const result = allocateLevels(
      input(
        [slot("one", ["rival", "trial"])],
        [candidate("rival", "a", "benchmark"), candidate("trial", "b", "experiment")],
      ),
    );
    expect(result.assignments[0]?.item_id).toBeNull();
  });

  test("held cells receive no assignment and an invalid qualified-candidate contract is visible", () => {
    expect(
      allocateLevels(input([slot("held", [], "picked"), slot("open", ["b"])], [candidate("b", "art-b")])).assignments,
    ).toEqual([{ cell_id: "open", item_id: "b", empty_reason: null }]);
    const { candidate_ids: _qualified, ...missing } = slot("open", []);
    expect(() => allocateLevels(input([missing], []))).toThrow("Missing qualified candidates");
  });
});

describe("one level slot specification", () => {
  test("an empty specification only asks for a production level, no chapter or difficulty constraints", () => {
    expect(LEVEL_SLOT_SPEC.conditions(LevelSlotSpec.parse({}))).toEqual([
      { attribute: "usage", op: "EQ", value: "production" },
    ]);
  });

  test("model identity, raw-count availability and the requested version are required with a difficulty range", () => {
    const conditions = LEVEL_SLOT_SPEC.conditions(
      LevelSlotSpec.parse({
        steps: { min: 8, max: 12 },
        difficulty: { model: "l2", version: 2, win_rate: { min: 0.9 } },
        mechanisms: { freeze: { max: 0 } },
      }),
    );
    expect(conditions).toEqual(
      expect.arrayContaining([
        { attribute: "steps", op: "RANGE", value: { min: 8, max: 12 } },
        { attribute: "win_wins", op: "EXISTS" },
        { attribute: "difficulty_model", op: "EQ", value: "l2" },
        { attribute: "difficulty_model_version", op: "EQ", value: 2 },
        { attribute: "win_rate", op: "RANGE", value: { min: 0.9 } },
        { attribute: "mech_freeze", op: "RANGE", value: { max: 0 } },
      ]),
    );
    expect(LevelSlotSpec.safeParse({ difficulty: { model: "l2", win_rate: { min: 0.9 } } }).success).toBe(false);
    expect(LevelSlotSpec.safeParse({ steps: { min: 20, max: 10 } }).success).toBe(false);
  });
});
