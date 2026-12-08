// 发声管理与音效路由（B2-0018 §5）：槽并发丢最旧、全局并发按优先级抢占、`sfx.tap` 保留、墙钟限流、持续行驶声的开关、
// 没有手势之前不发声。全部用假时钟与假的合成器，不真实等待、不碰 WebAudio。
import { describe, expect, test } from "vitest";
import { type AudioPorts, SfxPlayer } from "../../../player/src/audio/player.ts";
import { type VoiceLimits, VoiceManager } from "../../../player/src/audio/voices.ts";
import { SFX_TABLE_KINDS, SfxRouter } from "../../../player/src/learn/sfx-slots.ts";
import {
  CUE_KINDS,
  type Cue,
  type CueFields,
  type CueKind,
  SFX_IDS,
  type SfxId,
  type SfxParams,
} from "../../../src/shared/index.ts";

/** 测试自己注入的参数：不读主题里的可调值。 */
function params(over: Partial<Record<SfxId, Partial<SfxParams>>> = {}): Record<SfxId, SfxParams> {
  return Object.fromEntries(
    SFX_IDS.map((id) => [id, { enabled: true, gainDb: -6, voices: 2, priority: 1, ...over[id] }]),
  ) as Record<SfxId, SfxParams>;
}

const LIMITS: VoiceLimits = { globalMax: 4, reserved: "sfx.tap", minIntervalMs: { "sfx.board": 60 } };

describe("voice manager", () => {
  test("a slot over its concurrency drops its own oldest voice", () => {
    const m = new VoiceManager(params({ "sfx.board": { voices: 2 } }), { ...LIMITS, minIntervalMs: {} });
    const first = m.request({ id: "sfx.board", durMs: 1000 }, 0);
    m.request({ id: "sfx.board", durMs: 1000 }, 1);
    const third = m.request({ id: "sfx.board", durMs: 1000 }, 2);
    if (!first.admitted || !third.admitted) throw new Error("expected both to be admitted");
    expect(third.evicted).toEqual([first.voice]);
    expect(m.active(3)).toHaveLength(2);
  });

  test("a full pool drops the lowest priority voice, and the oldest among equals", () => {
    const m = new VoiceManager(
      params({
        "sfx.reveal": { priority: 3, voices: 4 },
        "sfx.depart": { priority: 2, voices: 4 },
        "sfx.full": { priority: 5 },
      }),
      LIMITS,
    );
    // 非保留槽至多 globalMax − 1 = 3 路。
    const a = m.request({ id: "sfx.depart", durMs: 1000 }, 0);
    const b = m.request({ id: "sfx.depart", durMs: 1000 }, 1);
    m.request({ id: "sfx.reveal", durMs: 1000 }, 2);
    const full = m.request({ id: "sfx.full", durMs: 1000 }, 3);
    if (!a.admitted || !b.admitted || !full.admitted) throw new Error("expected admissions");
    expect(full.evicted).toEqual([a.voice]);
  });

  test("a voice that ranks below everything playing is not admitted and drops nobody", () => {
    const m = new VoiceManager(
      params({ "sfx.full": { priority: 5, voices: 4 }, "sfx.counter": { priority: 1 } }),
      LIMITS,
    );
    for (let i = 0; i < 3; i++) m.request({ id: "sfx.full", durMs: 1000 }, i);
    expect(m.request({ id: "sfx.counter", durMs: 1000 }, 5)).toEqual({ admitted: false, reason: "outranked" });
    expect(m.active(6)).toHaveLength(3);
  });

  test("sfx.tap is reserved: it is admitted when the pool is full and is never the one dropped", () => {
    const m = new VoiceManager(params({ "sfx.full": { priority: 5, voices: 8 }, "sfx.tap": { priority: 1 } }), LIMITS);
    for (let i = 0; i < 6; i++) m.request({ id: "sfx.full", durMs: 1000 }, i);
    const tap = m.request({ id: "sfx.tap", durMs: 1000 }, 10);
    expect(tap.admitted).toBe(true);
    // 压满以后，其他槽的新声音只会顶掉非保留的声音。
    const more = m.request({ id: "sfx.full", durMs: 1000 }, 11);
    if (!more.admitted) throw new Error("expected admission");
    expect(more.evicted.every((v) => v.id !== "sfx.tap")).toBe(true);
    expect(m.active(12).filter((v) => v.id === "sfx.tap")).toHaveLength(1);
    expect(m.active(12).length).toBeLessThanOrEqual(LIMITS.globalMax);
  });

  test("a rate-limited slot is throttled by the wall clock, and finished voices free their slot", () => {
    const m = new VoiceManager(params({ "sfx.board": { voices: 1 } }), LIMITS);
    expect(m.request({ id: "sfx.board", durMs: 30 }, 1000).admitted).toBe(true);
    expect(m.request({ id: "sfx.board", durMs: 30 }, 1020)).toEqual({ admitted: false, reason: "throttled" });
    expect(m.request({ id: "sfx.board", durMs: 30 }, 1100).admitted).toBe(true);
    expect(m.active(1100)).toHaveLength(1);
    expect(m.active(1200)).toHaveLength(0);
  });

  test("a disabled slot is silent; stop ends a sustained voice", () => {
    const m = new VoiceManager(params({ "sfx.reveal": { enabled: false } }), LIMITS);
    expect(m.request({ id: "sfx.reveal", durMs: 100 }, 0)).toEqual({ admitted: false, reason: "disabled" });
    m.request({ id: "sfx.drive", durMs: null }, 0);
    expect(m.active(1_000_000)).toHaveLength(1);
    expect(m.stop("sfx.drive")).toHaveLength(1);
    expect(m.active(1_000_001)).toHaveLength(0);
  });
});

const cue = <K extends CueKind>(kind: K, fields: CueFields[K]): Cue =>
  ({ attempt: 0, step: 1, tick: 1, kind, ...fields }) as unknown as Cue;
const accepted = (...carIds: string[]): Cue =>
  cue("tap.accepted", { carIds, docks: carIds.map((_, i) => i), via: "column", dispatched: 1 });

describe("sfx router", () => {
  test("every cue kind has an entry in the sound table", () => {
    expect([...SFX_TABLE_KINDS].sort()).toEqual([...CUE_KINDS].sort());
  });

  test("the drive sound starts with the first car in flight and stops when the last one arrives", () => {
    const r = new SfxRouter();
    const ids = (cues: readonly { id: SfxId }[]): SfxId[] => cues.map((c) => c.id);
    expect(ids(r.route(accepted("a")))).toContain("sfx.drive");
    expect(ids(r.route(accepted("b")))).not.toContain("sfx.drive");
    expect(r.route(cue("car.arrived", { carId: "a", dock: 0 }))).toEqual([]);
    expect(r.route(cue("car.arrived", { carId: "b", dock: 1 }))).toEqual([{ id: "sfx.drive", stop: true }]);
  });

  test("a pair adds the link click; a car that has not settled is rejected silently", () => {
    const r = new SfxRouter();
    expect(r.route(accepted("a", "b")).map((c) => c.id)).toContain("sfx.pair_link");
    expect(r.route(cue("tap.rejected", { carId: "a", reason: "notSettled" }))).toEqual([]);
    expect(r.route(cue("tap.rejected", { carId: "a", reason: "frozen", left: 1 })).map((c) => c.id)).toEqual([
      "sfx.reject",
    ]);
  });
});

describe("sfx player", () => {
  function setup() {
    const calls: string[] = [];
    let now = 0;
    const ctx = {
      destination: {},
      createGain: () => ({ gain: { value: 0 }, connect: () => undefined }),
      resume: async () => void calls.push("resume"),
      suspend: async () => void calls.push("suspend"),
    } as unknown as AudioContext;
    const ports: AudioPorts = {
      createContext: () => {
        calls.push("create");
        return ctx;
      },
      nowMs: () => now,
      durationMs: () => 100,
      synth: (_c, _o, call) => {
        calls.push(`play ${call.id}`);
        return { stop: () => calls.push(`stop ${call.id}`) };
      },
    };
    const player = new SfxPlayer(params(), ports);
    return { player, calls, advance: (ms: number) => (now += ms) };
  }

  test("nothing sounds, and no context exists, before the first gesture", () => {
    const { player, calls } = setup();
    player.handleCues([accepted("a")]);
    expect(calls).toEqual([]);
    player.unlock();
    expect(calls).toEqual(["create", "resume"]);
    player.handleCues([accepted("b")]);
    expect(calls.filter((c) => c.startsWith("play"))).toContain("play sfx.tap");
  });

  test("a hidden page is suspended and silent; coming back resumes", () => {
    const { player, calls } = setup();
    player.unlock();
    player.setHidden(true);
    expect(calls).toContain("suspend");
    calls.length = 0;
    player.handleCues([accepted("a")]);
    expect(calls).toEqual([]);
    player.setHidden(false);
    expect(calls).toEqual(["resume"]);
  });

  test("the drive sound is one voice shared by every car", () => {
    const { player, calls } = setup();
    player.unlock();
    player.handleCues([accepted("a"), accepted("b")]);
    expect(calls.filter((c) => c === "play sfx.drive")).toHaveLength(1);
  });
});
