import { describe, expect, test } from "vitest";
import type { CatPen } from "../../src/shared/motion/cat-v1.ts";
import { drawPuppy } from "../../src/shared/motion/puppy-v1.ts";

type Mark = { kind: string; values: unknown[] };
function recorder() {
  const marks: Mark[] = [];
  const record = (kind: string, ...values: unknown[]) => marks.push({ kind, values });
  const pen: CatPen = {
    clear: () => record("clear"),
    moveTo: (...v) => record("moveTo", ...v),
    lineTo: (...v) => record("lineTo", ...v),
    bezierCurveTo: (...v) => record("bezierCurveTo", ...v),
    stroke: (...v) => record("stroke", ...v),
    disk: (...v) => record("disk", ...v),
    panel: (...v) => record("panel", ...v),
  };
  return { pen, marks };
}

function frame(time: number, ink = "#ffffff80") {
  const result = recorder();
  drawPuppy(result.pen, time, ink);
  return result.marks;
}

describe("puppy chasing a bus", () => {
  test("draws a repeatable representative frame and passes fade ink into every brush", () => {
    const marks = frame(0.165);
    expect(marks).toEqual(frame(0.165));
    expect(marks[0]).toEqual({ kind: "clear", values: [] });
    for (const mark of marks) {
      if (["stroke", "disk"].includes(mark.kind)) expect(mark.values).toContain("#ffffff80");
      if (mark.kind === "panel") {
        const ink = String(mark.values.at(-1));
        expect(ink.slice(0, 7)).toBe("#ffffff");
        expect(Number.parseInt(ink.slice(7), 16)).toBeLessThanOrEqual(128);
      }
    }
    expect(marks.filter((mark) => mark.kind === "disk")).toHaveLength(5);
    expect(frame(0.305)).not.toEqual(marks);
  });

  test("rejects an invalid time or color before touching the previous frame", () => {
    for (const time of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const { pen, marks } = recorder();
      expect(() => drawPuppy(pen, time, "#ffffff")).toThrow("Invalid puppy motion elapsed");
      expect(marks).toEqual([]);
    }
    for (const ink of ["red", "#fff", "#ffffff\n", "#fffffg", "url(example)"]) {
      const { pen, marks } = recorder();
      expect(() => drawPuppy(pen, 0.165, ink)).toThrow("Invalid puppy motion ink");
      expect(marks).toEqual([]);
    }
  });

  test("keeps all curve controls and pixels in the host bounds even after a long wait", () => {
    for (const time of [0, 0.165, 1e9, ...Array.from({ length: 100 }, (_, i) => i * 0.0056)]) {
      const marks = frame(time);
      for (const { kind, values } of marks) {
        const numbers = values.filter((v): v is number => typeof v === "number");
        expect(numbers.every(Number.isFinite)).toBe(true);
        if (kind === "moveTo" || kind === "lineTo" || kind === "bezierCurveTo") {
          for (const [i, coordinate] of numbers.entries()) {
            expect(Math.abs(coordinate)).toBeLessThan(i % 2 === 0 ? 73 : 40);
          }
        }
      }
      // 两只脚的小短横画在各自的足底，两腿半周期错开，始终至少有一只接地。
      const pawTips = marks
        .filter((mark, i) => {
          const next = marks[i + 1];
          return mark.kind === "lineTo" && next?.kind === "stroke" && next.values[1] === 2;
        })
        .map((mark) => Number(mark.values[1]));
      expect(pawTips).toHaveLength(2);
      expect(pawTips.every((y) => y <= 23 && y >= 18.8)).toBe(true);
      expect(pawTips.some((y) => Math.abs(y - 23) < 1e-8)).toBe(true);
    }
  });
});
