import { expect, test } from "vitest";
import { sourceChanges } from "../../domain/source-changes.ts";

test("preview compares sources by role and position, including reused, added and removed leaves", () => {
  const link = (item_id: string, role: string, position: number | null, source_item_id: string) => ({
    item_id,
    role,
    position,
    source_item_id,
  });
  const changes = sourceChanges(
    [{ cell_id: "pick", expected_item_id: "first", item_id: "second" }],
    [
      link("first", "base", null, "same"),
      link("first", "detail", 0, "a"),
      link("first", "detail", 1, "b"),
      link("second", "base", null, "same"),
      link("second", "detail", 0, "c"),
      link("second", "mask", null, "m"),
    ],
  );
  expect(changes.map((s) => [s.role, s.position, s.before_item_id, s.after_item_id])).toEqual([
    ["base", null, "same", "same"],
    ["detail", 0, "a", "c"],
    ["detail", 1, "b", null],
    ["mask", null, null, "m"],
  ]);
});
