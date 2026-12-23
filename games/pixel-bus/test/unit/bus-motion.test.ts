import { describe, expect, test } from "vitest";
import { drawBus } from "../../src/shared/motion/bus-v1.ts";
import type { CatPen } from "../../src/shared/motion/cat-v1.ts";
import { drawHeart } from "../../src/shared/motion/heart-v1.ts";

function recordingPen() {
  const calls: { op: string; args: (number | string)[] }[] = [];
  const record = (op: string, ...args: (number | string)[]) => calls.push({ op, args });
  const points: [number, number][] = [];
  const inks: string[] = [];
  const point = (x: number, y: number) => points.push([x, y]);
  const pen: CatPen = {
    clear() {
      record("clear");
    },
    moveTo(x, y) {
      point(x, y);
      record("move", x, y);
    },
    lineTo(x, y) {
      point(x, y);
      record("line", x, y);
    },
    bezierCurveTo(a, b, c, d, x, y) {
      point(a, b);
      point(c, d);
      point(x, y);
      record("curve", a, b, c, d, x, y);
    },
    stroke(ink, width) {
      inks.push(ink);
      expect(width).toBeGreaterThan(0);
      record("stroke", ink, width);
    },
    disk(x, y, radius, ink) {
      point(x - radius, y - radius);
      point(x + radius, y + radius);
      inks.push(ink);
      record("disk", x, y, radius, ink);
    },
    panel(x, y, width, height, radius, ink) {
      point(x - width / 2, y - height / 2);
      point(x + width / 2, y + height / 2);
      inks.push(ink);
      record("panel", x, y, width, height, radius, ink);
    },
  };
  return { pen, calls, points, inks };
}

for (const [name, draw, period] of [
  ["bus", drawBus, 1.8],
  ["heart", drawHeart, 2.4],
] as const) {
  describe(`${name} motion drawing`, () => {
    test("uses only the finite pen contract and supplied opacity throughout a long wait", () => {
      const ink = "#fefdfb7f";
      for (const time of [0, 0.165, 0.6, 1.2, 1.95, 2.03, 3, 99, 3600, Number.MAX_VALUE]) {
        const { pen, points, inks, calls } = recordingPen();
        draw(pen, time, ink);
        expect(calls[0]?.op).toBe("clear");
        expect(points.length).toBeGreaterThan(25);
        expect(inks.length).toBeGreaterThan(4);
        expect(new Set(inks)).toEqual(new Set([ink]));
        for (const [x, y] of points) {
          expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
          expect(Math.abs(x)).toBeLessThanOrEqual(70);
          expect(Math.abs(y)).toBeLessThanOrEqual(40);
        }
      }
    });

    test("returns the same drawing on replay and closes its loop without accumulating drift", () => {
      const first = recordingPen();
      const replay = recordingPen();
      const later = recordingPen();
      draw(first.pen, 0, "#ffffffff");
      draw(replay.pen, 0, "#ffffffff");
      draw(later.pen, period, "#ffffffff");
      expect(replay.calls).toEqual(first.calls);
      expect(later.calls).toEqual(first.calls);
      const middle = recordingPen();
      draw(middle.pen, 0.3, "#ffffffff");
      expect(middle.calls).not.toEqual(first.calls);
    });

    test("road pixels remain continuous across the scrolling seam", () => {
      const road = (time: number) => {
        const { pen, calls } = recordingPen();
        draw(pen, time, "#ffffffff");
        return calls
          .filter((c) => c.op === "panel" && Number(c.args[1]) > 25)
          .map((c) => [Number(c.args[0]), Number(c.args[2])]);
      };
      const before = road(period / 4 - 1e-7);
      const after = road(period / 4 + 1e-7);
      expect(before.length).toBeGreaterThan(1);
      expect(before).toEqual(after.map((point) => point.map((v) => expect.closeTo(v, 3))));
    });

    test.each([-1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
      "rejects invalid elapsed time %s before touching the canvas",
      (time) => {
        const { pen, calls } = recordingPen();
        expect(() => draw(pen, time, "#ffffffff")).toThrow(/Invalid .* motion time/);
        expect(calls).toEqual([]);
      },
    );
  });
}

test("heart preview at the shared representative time includes a complete pixel heart above the bus", () => {
  const { pen, calls } = recordingPen();
  drawHeart(pen, 0.165, "#ffffffff");
  const heart = calls.filter((call) => call.op === "panel" && typeof call.args[1] === "number" && call.args[1] < -20);
  expect(heart.length).toBeGreaterThan(12);
  const left = heart.some(({ args }) => typeof args[0] === "number" && args[0] < -3);
  const right = heart.some(({ args }) => typeof args[0] === "number" && args[0] > 3);
  expect(left && right).toBe(true);
});
