// 脚本化驱动器（B2-0018 §9 T1、T2、金样本）：把一串「被接受的动作」交给 `Game`，每个动作之前先推进到它可受理再执行；
// 一直等不到（画面静止了还不可受理）就跳过这个动作。可受理与否只看会话状态，所以在任何时长方案下，动作序列的结果相同。
import {
  type Cue,
  Game,
  type GameEvent,
  type GameInput,
  type GameOptions,
  type SessionLevel,
  SplitMix64,
  type TimingPlan,
} from "../../../src/shared/index.ts";

/** 金样本与确定性测试专用方案：驶入有上限、前移与起身有延迟，其余也都不是默认值。 */
export const GOLDEN_PLAN: TimingPlan = {
  carSpeed: 60,
  driveBaseTicks: 6,
  driveMaxTicks: 40,
  shiftDelayTicks: 3,
  beadSpeed: 30,
  beadStartDelayTicks: 4,
  endgameBoost: 1,
  crowdSpread: 0.1,
  doorTicks: 20,
  departTicks: 25,
  sixthTicks: 24,
};

export type Action =
  /** 点第 col 列的队首车（可发才点）。 */
  | { k: "tap"; col: number }
  /** 画面静止后无条件点这辆车（用来产生拒绝）。 */
  | { k: "try"; id: string }
  | { k: "shuffle" }
  | { k: "sixth" }
  /** 画面静止后进入任选，再按 `then` 退出：选中第一个可选的后排车、点队首、或取消。 */
  | { k: "pick"; exit: "choose" | "front" | "cancel" }
  | { k: "revive" }
  | { k: "giveUp" }
  | { k: "restart" }
  /** 不管状态，直接发这个输入（用来产生拒绝）。 */
  | { k: "raw"; input: GameInput }
  /** 空转若干步。 */
  | { k: "wait"; steps: number };

export interface InputRecord {
  readonly step: number;
  readonly input: GameInput;
}

export interface DriveResult {
  readonly record: InputRecord[];
  /** 被执行的动作（跳过的不在里面）。 */
  readonly executed: string[];
  /** 驱动结束时一共推进的步数。 */
  readonly steps: number;
}

const LIMIT = 200_000;

const live = (game: Game): boolean => game.state === "playing" || game.state === "reaction";

/** 推进到 `ready()` 成立（返回 true）；`skip()` 成立（返回 false）。 */
function advance(game: Game, ready: () => boolean, skip: () => boolean): boolean {
  for (let i = 0; i < LIMIT; i++) {
    if (ready()) return true;
    if (skip()) return false;
    game.step();
  }
  throw new Error("drive: the action never became acceptable");
}

function send(game: Game, record: InputRecord[], input: GameInput): void {
  record.push({ step: game.stepCount + 1, input });
  game.send(input);
  game.step();
}

const firstSelectable = (game: Game): string | undefined =>
  game.session.carIds().find((id) => game.session.isSelectableBack(id) && game.tapRefusal(id) === null);

/** 按脚本驱动，返回输入记录。 */
export function drive(game: Game, actions: readonly Action[]): DriveResult {
  const record: InputRecord[] = [];
  const executed: string[] = [];
  const quiet = () => game.presenter.playbackStopped();
  for (const action of actions) {
    switch (action.k) {
      case "tap": {
        const front = (): string | null => game.session.frontCar(action.col);
        const ok = advance(
          game,
          () => live(game) && front() !== null && game.tapRefusal(front() as string) === null,
          () => quiet() || !live(game),
        );
        if (ok) send(game, record, { k: "tapCar", id: front() as string });
        if (ok) executed.push(`tap ${action.col}`);
        break;
      }
      case "try": {
        const ok = advance(
          game,
          () => live(game) && quiet(),
          () => !live(game),
        );
        if (ok) send(game, record, { k: "tapCar", id: action.id });
        if (ok) executed.push(`try ${action.id}`);
        break;
      }
      case "shuffle": {
        const ok = advance(
          game,
          () => live(game) && game.session.inventory.shuffle > 0 && game.session.canShuffle(),
          () => quiet() || !live(game),
        );
        if (ok) send(game, record, { k: "tool", tool: "shuffle" });
        if (ok) executed.push("shuffle");
        break;
      }
      case "sixth": {
        const ready = () =>
          !game.session.sixthOpened &&
          (game.state === "playing" || (game.state === "reaction" && game.session.sixthHelps()));
        const ok = advance(game, ready, () => quiet() || !live(game));
        if (ok) send(game, record, { k: "tool", tool: "sixth" });
        if (ok) executed.push("sixth");
        break;
      }
      case "pick": {
        const ready = () => live(game) && quiet() && game.session.inventory.pick > 0 && game.session.pickUseful();
        const ok = advance(game, ready, () => !live(game) || (quiet() && !ready()));
        if (!ok) break;
        send(game, record, { k: "tool", tool: "pick" });
        if (game.state !== "pick") throw new Error("drive: the pick mode was not entered");
        if (action.exit === "cancel") send(game, record, { k: "cancelPick" });
        else if (action.exit === "front") {
          const col = game.session.columns.findIndex(
            (column) => column[0] !== undefined && game.tapRefusal(column[0]) === null,
          );
          send(game, record, { k: "tapCar", id: game.session.frontCar(col) as string });
        } else send(game, record, { k: "tapCar", id: firstSelectable(game) as string });
        executed.push(`pick ${action.exit}`);
        break;
      }
      case "revive":
      case "giveUp": {
        const ok = advance(
          game,
          () => game.state === "revive",
          () => game.state === "won" || game.state === "failed" || (game.state === "playing" && quiet()),
        );
        if (ok) send(game, record, { k: action.k });
        if (ok) executed.push(action.k);
        break;
      }
      case "restart":
        send(game, record, { k: "restart" });
        executed.push("restart");
        break;
      case "raw":
        send(game, record, action.input);
        executed.push(`raw ${action.input.k}`);
        break;
      case "wait":
        for (let i = 0; i < action.steps; i++) game.step();
        break;
    }
  }
  return { record, executed, steps: game.stepCount };
}

/** 脚本之后推进到结局：胜、败、复活弹窗，或画面静止且仍可发。 */
export function finish(game: Game): void {
  for (let i = 0; i < LIMIT; i++) {
    if (game.state === "won" || game.state === "failed" || game.state === "revive") return;
    if (game.state === "playing" && game.presenter.playbackStopped()) return;
    game.step();
  }
  throw new Error("drive: the game never settled");
}

/** 按输入记录重放：输入在记录的那一步的 ② 段生效；每 `frame` 步取一次 cue。返回全部 cue。 */
export function replay(
  level: SessionLevel,
  record: readonly InputRecord[],
  steps: number,
  frame: number,
  options: GameOptions,
): Cue[] {
  const game = new Game(level, options);
  const cues = game.drainCues();
  for (let step = 1; step <= steps; step++) {
    for (const entry of record) if (entry.step === step) game.send(entry.input);
    game.step();
    if (step % frame === 0 || step === steps) cues.push(...game.drainCues());
  }
  return cues;
}

/** 键按字典序的 JSON 一行（金样本的行格式）。 */
export function cueLine(cue: Cue): string {
  const sorted = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sorted);
    if (typeof value === "object" && value !== null)
      return Object.fromEntries(
        Object.entries(value)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([k, v]) => [k, sorted(v)]),
      );
    return value;
  };
  return JSON.stringify(sorted(cue));
}

/** 按输入记录一步一步重放，每步之后把本步的 cue 与宿主事件交给 `visit`（此刻的 `game` 是本步结束后的状态）。 */
export function walk(
  level: SessionLevel,
  record: readonly InputRecord[],
  steps: number,
  options: GameOptions,
  visit: (game: Game, cues: Cue[], events: GameEvent[]) => void,
): Game {
  const game = new Game(level, options);
  visit(game, game.drainCues(), game.drainEvents());
  for (let step = 1; step <= steps; step++) {
    for (const entry of record) if (entry.step === step) game.send(entry.input);
    game.step();
    visit(game, game.drainCues(), game.drainEvents());
  }
  return game;
}

/** 随机脚本（种子固定）：随机的点按与道具，用来在随机关上产生各种局面。 */
export function randomScript(seed: number, lengths: readonly number[], length: number): Action[] {
  const rng = new SplitMix64(BigInt(seed));
  return Array.from({ length }, (): Action => {
    const roll = rng.below(16);
    if (roll < 9) return { k: "tap", col: rng.below(lengths.length) };
    if (roll > 13) {
      const col = rng.below(lengths.length);
      return { k: "try", id: `${col}-${rng.below(lengths[col] as number)}` };
    }
    if (roll === 9) return { k: "shuffle" };
    if (roll === 10) return { k: "sixth" };
    if (roll === 11) return { k: "pick", exit: (["choose", "front", "cancel"] as const)[rng.below(3)] as "choose" };
    if (roll === 12) return { k: "revive" };
    return { k: "wait", steps: 1 + rng.below(40) };
  });
}
