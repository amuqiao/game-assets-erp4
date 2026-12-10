// 规则核对向量 `bead-bus2-rule-vector@2`（B2-0013 §3）：沿获胜见证逐步回放（5 个车位、归还即时），记录每步可点的列、
// 各列位置 0、1 的可见视图（`Attempt.view`，经 `Session.display`：剪影、问号、遮罩数字、冰冻数与双车连接）、点的列、本步发出的车（双车
// 两辆）、锁定、累计发车、等待车、本步的机制结算事件（cue 名同 B2-0018）与是否获胜。只给引擎移植方逐步对拍，含见证。
import { z } from "@erp4/sdk";
import type { CueKind, Level } from "../../shared/index.ts";
import { DOCKS, SESSION_DEFAULTS, Session } from "../../shared/index.ts";

export const RULE_VECTOR_FORMAT = "bead-bus2-rule-vector@2";

/** 记进向量的机制结算事件。 */
const EVENT_KINDS: ReadonlySet<CueKind> = new Set([
  "mystery.revealed",
  "freeze.thawed",
  "tunnel.opened",
  "tunnel.revealed",
]);

const View = z.union([
  z.strictObject({ kind: z.literal("silhouette") }),
  z.strictObject({ kind: z.literal("mystery") }),
  z.strictObject({ kind: z.literal("tunnel"), number: z.int() }),
  z.strictObject({
    kind: z.literal("car"),
    color: z.string(),
    seats: z.int(),
    freeze: z.int(),
    pair: z.strictObject({ side: z.enum(["left", "right"]), partner: z.string().nullable() }).nullable(),
  }),
]);

const FrontCar = z.strictObject({ id: z.string(), view: View });

export const RuleVector = z.strictObject({
  format: z.literal(RULE_VECTOR_FORMAT),
  id: z.int(),
  rules: z.strictObject({ docks: z.int(), release: z.literal("IMMEDIATE"), reveal_k: z.int() }),
  witness: z.array(z.int()),
  steps: z.array(
    z.strictObject({
      dispatchable: z.array(z.int()),
      front: z.array(z.array(FrontCar.nullable())),
      tap: z.int(),
      group: z.array(z.string()),
      locks: z.array(z.string()),
      dispatched: z.int(),
      waiting: z.array(z.string()),
      events: z.array(z.looseObject({ kind: z.string() })),
      win: z.boolean(),
    }),
  ),
});
export type RuleVector = z.output<typeof RuleVector>;

export function ruleVector(level: Level, id: number): RuleVector {
  const session = new Session(level);
  let events: { kind: string }[] = [];
  session.cueSink = (kind, fields) => {
    if (EVENT_KINDS.has(kind)) events.push({ kind, ...fields });
  };
  session.settleAll();
  const steps = level.witness.map((col, step) => {
    events = [];
    const dispatchable = session.dispatchableColumns();
    const front = level.columns.map((_, c) =>
      [0, 1].map((p) => {
        const car = session.columns[c]?.[p];
        return car === undefined ? null : { id: car, view: session.display(car) };
      }),
    );
    const tap = session.frontCar(col);
    const before = session.locks.length;
    if (tap === null || session.tapCar(tap) !== "dispatched")
      throw new Error(`rule vector ${id}: witness step ${step} (column ${col}) was refused`);
    const group = [...session.lastDispatched];
    session.settleAll();
    return {
      dispatchable,
      front,
      tap: col,
      group,
      locks: session.locks.slice(before).map((l) => `${l.carId}@${l.r},${l.c}`),
      dispatched: session.dispatched,
      waiting: [...session.waitingCars()],
      events,
      win: session.isWin(),
    };
  });
  if (!session.isWin()) throw new Error(`rule vector ${id}: the witness does not win`);
  return {
    format: RULE_VECTOR_FORMAT,
    id,
    rules: { docks: DOCKS, release: "IMMEDIATE", reveal_k: SESSION_DEFAULTS.revealK },
    witness: [...level.witness],
    steps,
  };
}
