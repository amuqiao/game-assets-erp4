// 一次尝试的动作向量 `bead-bus2-attempt-vector@1`（B2-0002 §6）：小关卡（半数带机制）+ 种子化的随机动作（点车与三个原语：
// 重新排列、改车位数、复活），由 `Attempt` 逐步记录结果、状态字节、锁定与全部判定，一行一个 JSON、键按字典序，逐字节与
// `test/fixtures/golden/attempt/<夹具>.jsonl` 比对。第一行是头：格式、规则版本、规则参数与关卡。引擎移植方（Unity）按
// 头建关、按行执行动作、逐行对拍。规则有合理改动时用 `pnpm --filter @erp4/game-bead-bus2 golden:attempt` 重新生成，
// 升 `RULES_VERSION`，并在提交说明里列出差异原因。
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  ATTEMPT_DEFAULTS,
  Attempt,
  type LockEvent,
  mechanismOf,
  RULES_VERSION,
  SplitMix64,
} from "../../src/shared/index.ts";
import { level, randomLevel, sprinkleMechanisms, type TestLevel } from "./support/levels.ts";

const FORMAT = "bead-bus2-attempt-vector@1";
const DIR = new URL("../fixtures/golden/attempt/", import.meta.url);
const MAX_BYTES = 60_000;

type Action =
  | { readonly k: "tap"; readonly id: string }
  | { readonly k: "reorder"; readonly columns: readonly (readonly string[])[] }
  | { readonly k: "setDocks"; readonly docks: number }
  | { readonly k: "revive"; readonly order: readonly number[] };

const plain = (seed: number): TestLevel =>
  randomLevel(seed, { w: [3, 6], h: [3, 6], colors: [2, 4], columns: [2, 4], maxSeats: 4, maxCars: 12 });

/** 一列 7 辆单座车：前 5 辆停满 5 个车位后卡住（车位压力、改车位数、复活）。 */
const FULL = level(["a", "b", "c", "d", "e", "g", "f"], [["a1", "b1", "c1", "d1", "e1", "f1", "g1"]]);

interface Fixture {
  readonly name: string;
  readonly lv: TestLevel;
  readonly seed: number;
  /** 随机动作之前先执行的固定动作。 */
  readonly script?: readonly Action[];
}

const taps = (...ids: string[]): Action[] => ids.map((id) => ({ k: "tap", id }));

const FIXTURES: readonly Fixture[] = [
  // 停满 5 个车位后点第 6 辆（车位不足），再随机。
  { name: "full", lv: FULL, seed: 1, script: taps("0-0", "0-1", "0-2", "0-3", "0-4", "0-5") },
  { name: "plain-3", lv: plain(3), seed: 3 },
  { name: "plain-11", lv: plain(11), seed: 11 },
  { name: "mech-4", lv: sprinkleMechanisms(plain(4), 4), seed: 4 },
  { name: "mech-8", lv: sprinkleMechanisms(plain(8), 8), seed: 8 },
  { name: "mech-16", lv: sprinkleMechanisms(plain(16), 16), seed: 16 },
];

/** 键按字典序递归排好的 JSON（与 cue 金样本同一写法）。 */
function line(value: unknown): string {
  const sort = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(sort)
      : v !== null && typeof v === "object"
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, sort((v as Record<string, unknown>)[k])]),
          )
        : v;
  return JSON.stringify(sort(value));
}

const hex = (bytes: Uint8Array): string => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

/** 随机挑一个动作：多半点车；其余是交换两辆普通车、改车位数（不少于等待车数）、复活等待车的一个升序子集。 */
function pickAction(t: Attempt, rng: SplitMix64): Action {
  const roll = rng.below(20);
  const ids = t.columns.flat();
  if (roll < 14) return { k: "tap", id: ids[rng.below(ids.length)] as string };
  const plainIds = ids.filter((id) => mechanismOf(t.car(id).spec) === null);
  if (roll < 17 && plainIds.length >= 2) {
    const a = plainIds[rng.below(plainIds.length)] as string;
    const b = plainIds[rng.below(plainIds.length)] as string;
    const columns = t.columns.map((queue) => queue.map((id) => (id === a ? b : id === b ? a : id)));
    return { k: "reorder", columns };
  }
  const waiting = t.waitingCars().length;
  if (roll < 19 || waiting === 0) {
    const low = Math.max(1, waiting);
    return { k: "setDocks", docks: low + rng.below(ATTEMPT_DEFAULTS.slots - low + 1) };
  }
  const order = Array.from({ length: waiting }, (_, i) => i).filter(() => rng.below(2) === 0);
  return { k: "revive", order: order.length > 0 ? order : [0] };
}

function run(t: Attempt, action: Action, observer: { lock(e: LockEvent): void }): unknown {
  switch (action.k) {
    case "tap": {
      const out = t.tap(action.id, observer);
      return typeof out === "string" ? out : { group: out.group };
    }
    case "reorder":
      t.reorder(action.columns);
      return "done";
    case "setDocks":
      t.setDocks(action.docks);
      return "done";
    case "revive":
      return t.revive(action.order, observer);
  }
}

function record({ name, lv, seed, script = [] }: Fixture): { text: string; seen: Set<string> } {
  const t = new Attempt(lv);
  const rng = new SplitMix64(BigInt(seed));
  const seen = new Set<string>();
  const lines = [line({ format: FORMAT, rules_version: RULES_VERSION, name, config: ATTEMPT_DEFAULTS, level: lv })];
  for (let i = 0; i < 80 && !t.isWon(); i++) {
    const action = script[i] ?? pickAction(t, rng);
    const locks: string[] = [];
    const result = run(t, action, {
      lock: (e) => void locks.push(`${e.carId}@${e.r},${e.c}${e.unblocked ? "!" : ""}`),
    });
    seen.add(`${action.k}:${typeof result === "string" ? result : "done"}`);
    lines.push(
      line({
        i,
        action,
        result,
        locks,
        state: hex(t.stateBytes()),
        columns: t.columns,
        waiting: t.waitingCars(),
        dispatched: t.dispatched,
        docks: t.dockCount(),
        views: t.columns.map((column) => column.slice(0, 2).map((id) => t.view(id))),
        judge: {
          dispatchable: t.dispatchable(),
          refusals: t.columns.map((_, col) => t.refusal(col)),
          stuck: t.isStuck(),
          won: t.isWon(),
        },
      }),
    );
  }
  return { text: `${lines.join("\n")}\n`, seen };
}

describe("attempt vectors (golden)", () => {
  for (const fixture of FIXTURES) {
    test(`${fixture.name}: the attempt replays the recorded actions byte for byte`, () => {
      const out = record(fixture);
      expect(out.text.length).toBeLessThanOrEqual(MAX_BYTES);
      const file = new URL(`${fixture.name}.jsonl`, DIR);
      if (process.env.GOLDEN_UPDATE === "1") {
        mkdirSync(DIR, { recursive: true });
        writeFileSync(file, out.text);
        return;
      }
      expect(out.text).toBe(readFileSync(file, "utf8"));
    });
  }

  test("the fixtures cover every action and every rule refusal", () => {
    const seen = new Set<string>();
    for (const fixture of FIXTURES) for (const s of record(fixture).seen) seen.add(s);
    for (const kind of [
      "tap:done",
      "tap:notFront",
      "tap:frozen",
      "tap:partnerNotFront",
      "tap:noDock",
      "reorder:done",
      "setDocks:done",
      "revive:done",
    ])
      expect(seen, kind).toContain(kind);
  });
});
