// 预览的自动演示（`level_preview`）：沿关卡的获胜见证发车。见证按「归还即时」算出，画面里要等车停稳、车位空出，所以
// 每个 tick 只在见证的下一列此刻能发时才点；能发的判定与玩家点车同一条。通关后停一会儿重新开始，循环演示。
import type { Game } from "../../src/shared/index.ts";

/** 通关后停多久再重新演示（tick）。 */
export const DEMO_REPLAY_TICKS = 120;

export class WitnessDemo {
  private readonly witness: readonly number[];
  private wonAt: number | null = null;

  constructor(witness: readonly number[]) {
    this.witness = witness;
  }

  /** 每个 tick 之前调用：需要时给游戏排一个输入。 */
  before(game: Game): void {
    if (game.pendingInputs > 0) return;
    if (game.state === "won") {
      this.wonAt ??= game.tick;
      if (game.tick - this.wonAt >= DEMO_REPLAY_TICKS) {
        this.wonAt = null;
        game.send({ k: "restart" });
      }
      return;
    }
    if (game.state !== "playing") throw new Error(`demo: the witness left the game in state ${game.state}`);
    const col = this.witness[game.session.dispatched];
    if (col === undefined) return;
    const id = game.session.frontCar(col);
    if (id === null) throw new Error(`demo: witness column ${col} is empty`);
    const refusal = game.tapRefusal(id);
    if (refusal === "waitCap") throw new Error(`demo: witness step ${game.session.dispatched} is over the wait cap`);
    if (refusal === null) game.send({ k: "tapCar", id });
  }
}
