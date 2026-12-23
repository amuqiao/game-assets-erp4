import { describe, expect, test, vi } from "vitest";
import { createMotionRuntime, type MotionInstance, type MotionState } from "../../../player/src/motion-runtime.ts";

function harness(purpose: "PLAY" | "PREVIEW" = "PLAY") {
  let next = 0;
  const callbacks = new Map<number, (time: number) => void>();
  const instances: ReturnType<typeof make>[] = [];
  const states: MotionState[] = [];
  function make() {
    let elapsed = 0;
    let exitAt: number | null = null;
    const instance = {
      advance: vi.fn((seconds: number) => {
        elapsed += seconds;
      }),
      ready: vi.fn(() => {
        exitAt = elapsed;
      }),
      cancel: vi.fn(),
      get frame() {
        return { done: exitAt !== null && elapsed - exitAt >= 0.5, elapsed };
      },
    } satisfies MotionInstance;
    return instance;
  }
  const draw = vi.fn();
  const failed = vi.fn();
  const runtime = createMotionRuntime({
    purpose,
    create: () => {
      const instance = make();
      instances.push(instance);
      return instance;
    },
    draw,
    failed,
    hidden: false,
    changed: (state) => states.push(state),
    scheduler: {
      request: (callback) => {
        const id = ++next;
        callbacks.set(id, callback);
        return id;
      },
      cancel: (id) => {
        callbacks.delete(id);
      },
    },
  });
  const tick = (time: number) => {
    const entry = [...callbacks.entries()][0];
    if (!entry) throw new Error("No pending frame");
    callbacks.delete(entry[0]);
    entry[1](time);
  };
  return { runtime, instances, callbacks, states, draw, failed, tick };
}

describe("motion page clock", () => {
  test("PREVIEW draws only the representative frame without requesting frames", () => {
    const h = harness("PREVIEW");
    expect(h.instances[0]?.frame.elapsed).toBe(0.165);
    expect(h.draw).toHaveBeenCalledTimes(1);
    expect(h.callbacks.size).toBe(0);
    h.runtime.ready();
    h.runtime.pause();
    h.runtime.visibility(true);
    h.runtime.visibility(false);
    expect(h.callbacks.size).toBe(0);
    expect(h.instances[0]?.ready).not.toHaveBeenCalled();
    h.runtime.dispose();
    expect(h.instances[0]?.cancel).toHaveBeenCalledOnce();
  });

  test("pause and visibility exclude hidden time and ignore cancelled callbacks", () => {
    const h = harness();
    h.tick(100);
    h.tick(200);
    const stale = [...h.callbacks.values()][0];
    h.runtime.pause();
    expect(h.callbacks.size).toBe(0);
    stale?.(5_000);
    expect(h.instances[0]?.frame.elapsed).toBeCloseTo(0.1);
    h.runtime.ready();
    expect(h.callbacks.size).toBe(1);
    expect(h.states.at(-1)?.paused).toBe(false);
    h.runtime.visibility(true);
    expect(h.callbacks.size).toBe(0);
    h.runtime.visibility(false);
    h.tick(20_000);
    expect(h.instances[0]?.frame.elapsed).toBeCloseTo(0.1);
    h.tick(20_100);
    expect(h.instances[0]?.frame.elapsed).toBeCloseTo(0.2);
  });

  test("switching playback rate keeps the current position and replay keeps the selected rate", () => {
    const h = harness();
    h.tick(0);
    h.tick(100);
    h.runtime.setPlaybackRate(2);
    expect(h.instances[0]?.frame.elapsed).toBeCloseTo(0.1);
    expect(h.callbacks.size).toBe(1);
    h.tick(200);
    expect(h.instances[0]?.frame.elapsed).toBeCloseTo(0.3);

    h.runtime.pause();
    h.runtime.setPlaybackRate(0.5);
    expect(h.callbacks.size).toBe(0);
    h.runtime.pause();
    h.tick(10_000);
    h.tick(10_100);
    expect(h.instances[0]?.frame.elapsed).toBeCloseTo(0.35);

    h.runtime.replay();
    h.tick(20_000);
    h.tick(20_100);
    expect(h.instances[1]?.frame.elapsed).toBeCloseTo(0.05);
  });

  test("the playback rate also applies to the simulated fade-out", () => {
    const h = harness();
    h.runtime.setPlaybackRate(2);
    h.runtime.ready();
    h.tick(0);
    h.tick(200);
    expect(h.states.at(-1)?.done).toBe(false);
    h.tick(250);
    expect(h.states.at(-1)?.done).toBe(true);
    expect(h.callbacks.size).toBe(0);
  });

  test("ready runs once, finishes without scheduling, and replay owns a new instance", () => {
    const h = harness();
    h.tick(0);
    h.runtime.ready();
    h.runtime.ready();
    expect(h.instances[0]?.ready).toHaveBeenCalledOnce();
    h.tick(0);
    h.tick(600);
    expect(h.states.at(-1)?.done).toBe(true);
    expect(h.callbacks.size).toBe(0);
    expect(h.instances[0]?.cancel).toHaveBeenCalledOnce();
    h.runtime.replay();
    expect(h.instances).toHaveLength(2);
    expect(h.instances[1]?.frame.elapsed).toBe(0);
    expect(h.callbacks.size).toBe(1);
    h.runtime.dispose();
    expect(h.callbacks.size).toBe(0);
    h.runtime.replay();
    expect(h.instances).toHaveLength(2);
  });

  test("simulating readiness while hidden waits for visibility before fading", () => {
    const h = harness();
    h.runtime.pause();
    h.runtime.visibility(true);
    h.runtime.ready();
    expect(h.states.at(-1)).toMatchObject({ paused: false, hidden: true, ready: true });
    expect(h.callbacks.size).toBe(0);
    h.runtime.visibility(false);
    expect(h.callbacks.size).toBe(1);
    h.runtime.dispose();
  });

  test("a render failure releases the active instance and every pending frame", () => {
    const h = harness();
    const error = new Error("drawing failed");
    h.draw.mockImplementationOnce(() => {
      throw error;
    });
    h.tick(0);
    expect(h.failed).toHaveBeenCalledWith(error);
    expect(h.callbacks.size).toBe(0);
    expect(h.instances[0]?.cancel).toHaveBeenCalledOnce();
    h.runtime.redraw();
    expect(h.draw).toHaveBeenCalledTimes(2);
  });
});
