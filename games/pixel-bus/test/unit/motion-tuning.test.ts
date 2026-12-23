import { expect, test, vi } from "vitest";
import { DepartureMotion, departureSpec } from "../../src/shared/motion/cat-v1.ts";
import { standardTuning } from "../../src/shared/motion/config.ts";
import { drawPuppy } from "../../src/shared/motion/puppy-v1.ts";
import { tunedFrame, tunedPen } from "../../src/shared/motion/tuned-v2.ts";

test.each([50, 200])("speed %i affects poses but never the exit clock", (speed) => {
  const clock = new DepartureMotion();
  const tuning = { ...standardTuning, speed, amplitude: 120 };
  clock.ready();
  clock.advance(departureSpec.exitSeconds / 2);
  const reference = new DepartureMotion();
  reference.advance((clock.frame.elapsed * speed) / 100);
  const pose = tunedFrame(clock.frame, tuning);
  expect(pose.elapsed).toBeCloseTo(reference.frame.elapsed);
  expect(pose.rightPaw).toBeCloseTo(reference.frame.rightPaw * 1.2);
  expect(pose.dotY).toBeLessThan(reference.frame.dotY);
  expect(pose).toMatchObject({ ready: true, done: false, opacity: 0.75 });
  clock.advance(departureSpec.exitSeconds / 2);
  expect(tunedFrame(clock.frame, tuning)).toMatchObject({ done: true, opacity: 0 });
});

test.each(["puppy_bus", "line_bus", "heart_bus"] as const)(
  "tuned %s strokes and suspension leave the road in place",
  (template) => {
    const sink = {
      clear: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      bezierCurveTo: vi.fn(),
      stroke: vi.fn(),
      disk: vi.fn(),
      panel: vi.fn(),
    };
    const pen = tunedPen(sink, template, 0.12, { ...standardTuning, stroke: 125, amplitude: 130 });
    pen.moveTo(-15, -5);
    pen.stroke("#ffffff", 4);
    pen.panel(0, 25, 2, 2, 0, "#ffffff");
    expect(sink.moveTo.mock.calls[0]?.[1]).not.toBe(-5);
    expect(sink.stroke).toHaveBeenCalledWith("#ffffff", 5);
    expect(sink.panel).toHaveBeenCalledWith(0, 25, 2, 2, 0, "#ffffff");
  },
);

test("puppy bus suspension never lifts the wheels or shifts the running dog", () => {
  function draw(amplitude: number) {
    const sink = {
      clear: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      bezierCurveTo: vi.fn(),
      stroke: vi.fn(),
      disk: vi.fn(),
      panel: vi.fn(),
    };
    drawPuppy(tunedPen(sink, "puppy_bus", 0.07, { ...standardTuning, amplitude }), 0.07, "#ffffff");
    return sink;
  }
  const original = draw(100);
  const tuned = draw(130);
  // 车灯随车厢起伏，后续的轮毂和小狗保持原位。
  expect(tuned.disk.mock.calls[0]).not.toEqual(original.disk.mock.calls[0]);
  expect(tuned.disk.mock.calls.slice(1)).toEqual(original.disk.mock.calls.slice(1));
  const paths = (sink: ReturnType<typeof draw>) => sink.moveTo.mock.calls.filter(([x, y]) => x > 15 || y === 17.7);
  expect(paths(tuned)).toEqual(paths(original));
});
