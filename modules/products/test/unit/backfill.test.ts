// Backfill values (ADR-0043 §5): only a new required GIVEN attribute takes one; MEASURED and PRODUCED ones (read from the
// original, written by the producing Job) never do, and a PRODUCED attribute is never required, so a change adding one
// asks for nothing.
import type { AttributeCheckSpec } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { addedRequired, checkBackfill } from "../../application/backfill.ts";

const spec = (name: string): AttributeCheckSpec => ({
  name,
  type: "STRING",
  required: false,
  item_type: null,
  constraints: {},
  enum_values: null,
});

describe("backfill", () => {
  test("a new optional PRODUCED attribute adds nothing to ask for", () => {
    const changes = [
      { path: "attributes.model", before: null, after: { name: "model", required: false, source: "PRODUCED" } },
    ];
    expect(addedRequired(changes)).toEqual([]);
  });

  test("a value for a PRODUCED or MEASURED attribute is refused, for a GIVEN one it is taken", () => {
    const specs = new Map(["model", "type", "length"].map((n) => [n, spec(n)]));
    const added = [
      { name: "model", source: "PRODUCED" },
      { name: "type", source: "GIVEN" },
      { name: "length", source: "MEASURED" },
    ];
    const { issues, values } = checkBackfill(specs, added, { model: "x", type: "SFX", length: "1" });
    expect(issues.map((i) => [i.name, i.code])).toEqual([
      ["model", "NOT_ALLOWED"],
      ["length", "NOT_ALLOWED"],
    ]);
    expect(values.single).toEqual({ type: "SFX" });
  });
});
