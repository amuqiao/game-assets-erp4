// 声明改动后对件的判定（ADR-0043 §5）：改名、回填、媒体、来源角色。
import { describe, expect, test } from "vitest";
import { type JudgeTarget, judgeRow, migratedAttributes } from "../../application/lifecycle-judge.ts";

const target = (over: Partial<JudgeTarget> = {}): JudgeTarget => ({
  attributes: [{ name: "title", type: "STRING", item_type: null, constraints: {}, enum_values: null, required: true }],
  media: { content: ["image/png"], report: [], max_bytes: 100 },
  sources: [],
  renames: [],
  drops: [],
  backfill: {},
  ...over,
});
const row = {
  id: "x",
  attributes: { name: "a" },
  media_type: "image/png",
  content_size_bytes: 10,
  report_media_type: null,
};

describe("migratedAttributes", () => {
  test("renames keep values and backfill fills only what is missing", () => {
    const t = target({ renames: [{ from: "name", to: "title" }], backfill: { title: "z", extra: 1 } });
    expect(migratedAttributes(t, { name: "a" })).toEqual({ title: "a", extra: 1 });
  });

  test("a dropped attribute loses its value; an undeclared one nobody dropped stays and does not fit", () => {
    const t = target({ drops: ["old"] });
    expect(migratedAttributes(t, { title: "a", old: true })).toEqual({ title: "a" });
    const stray = migratedAttributes(t, { title: "a", other: true });
    expect(judgeRow(t, row, stray, new Map())).toEqual(["UNKNOWN_ATTRIBUTE:other"]);
  });
});

describe("judgeRow", () => {
  test("a renamed attribute fits; the unrenamed one is missing", () => {
    const t = target({ renames: [{ from: "name", to: "title" }] });
    expect(judgeRow(t, row, migratedAttributes(t, row.attributes), new Map())).toEqual([]);
    expect(judgeRow(target(), row, row.attributes, new Map()).length).toBeGreaterThan(0);
  });

  test("media type, size and source roles are judged", () => {
    const t = target({
      renames: [{ from: "name", to: "title" }],
      sources: [{ role: "lead", required: true, many: null }],
    });
    const attributes = migratedAttributes(t, row.attributes);
    const codes = judgeRow(
      t,
      { ...row, media_type: "audio/mpeg", content_size_bytes: 1000 },
      attributes,
      new Map([["old", 1]]),
    );
    expect(codes).toEqual(
      expect.arrayContaining([
        "MEDIA_TYPE_NOT_ALLOWED",
        "CONTENT_TOO_LARGE",
        "SOURCE_ROLE_UNKNOWN:old",
        "SOURCE_REQUIRED:lead",
      ]),
    );
  });

  test("an optional role with `many` may be absent; once present its count must lie within `many` (as on creation)", () => {
    const t = target({
      sources: [
        { role: "derived", required: false, many: { min: 2, max: 3 } },
        { role: "lead", required: true, many: { min: 1, max: 2 } },
      ],
    });
    const judge = (counts: [string, number][]) =>
      judgeRow(t, row, { title: "a" }, new Map(counts)).filter((c) => c.startsWith("SOURCE_"));
    expect(judge([["lead", 1]])).toEqual([]);
    expect(
      judge([
        ["lead", 1],
        ["derived", 1],
      ]),
    ).toEqual(["SOURCE_REQUIRED:derived"]);
    expect(judge([["lead", 3]])).toEqual(["SOURCE_TOO_MANY:lead"]);
    expect(judge([])).toEqual(["SOURCE_REQUIRED:lead"]);
  });
});
