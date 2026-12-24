import { expect, test } from "vitest";
import { gridReport } from "../../scripts/art-profile-html.ts";
import { distribution, measureGrid } from "../../src/server/art/review/profile.ts";

const sample = (rows: string[]) => ({
  width: rows[0]!.length,
  height: rows.length,
  data: Uint8Array.from(
    [...rows.join("")].flatMap((v) => (v === "." ? [0, 0, 0, 0] : v === "b" ? [0, 0, 0, 255] : [255, 255, 255, 255])),
  ),
});
test("profiles count only repeated colors and keep the location of flat or empty rows", () => {
  const p = measureGrid(sample(["bbbw", "bbww", "wwww", "...."]));
  expect(p.rows.map((r) => r.colors)).toEqual([1, 2, 1, 0]);
  expect(p.rows.map((r) => r.change)).toEqual([0, 1, 2, 4]);
  expect(p.rows[3]?.empty).toBe(4);
  expect(p.rows[0]?.singletons).toBe(1);
  expect(p.halfRun).toBe(3);
  expect(measureGrid(sample(["bbww", "wwbb"])).turnover).toBe(0);
  expect(distribution([3, 1, 2])).toEqual([1.2, 2, 2.8]);
});
test("annotated borders require aligned foreground and background, and exclude the frame", () => {
  const img = sample(["bbww", "bbww"]);
  expect(measureGrid(img).subject).toBeNull();
  const s = measureGrid(img, ["0211", "0011"]).subject;
  expect(s?.area).toBe(5 / 8);
  expect(s?.core).toBe(1 / 8);
  expect(s?.contrast).toBe(1 / 3);
  for (const mask of [["0000", "0000"], ["1111", "1111"], ["11"], ["001x", "0011"]])
    expect(() => measureGrid(img, mask)).toThrow();
  expect(() => measureGrid(sample([".ww"]), ["100"])).toThrow();
});

test("reference bands use matching grid dimensions, never the central rectangle as a subject", () => {
  const img = measureGrid(sample(["bbww", "bbbb"]));
  const report = gridReport(img, [img, measureGrid(sample(["bb", "ww"]))]);
  expect(report).toContain("同尺寸参考 1 张");
  expect(report).toContain("1.5 / 1.5 / 1.5");
  expect(report).toContain("主体与轮廓未测");
});
