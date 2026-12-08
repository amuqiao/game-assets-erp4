// 学习版的命中区：参考像素里的一个点 → 一个输入（或「×2」开关）。车的命中区是它此刻画的位置（任选模式里整体上移）；
// 能不能发由规则判定（`Game.tapRefusal`），点了不能发的车给拒绝反馈，所以这里不另做判定。
import type { Game, GameInput } from "../../../src/shared/index.ts";
import { queueCars } from "../targets.ts";
import { cancelBar, contains, LEARN_POPUPS, type PopupRects, restartButton } from "./geometry.ts";

export type LearnAction = GameInput | { readonly k: "toggleFast" };

/** 画面当下的状态：任选模式的上移量（参考像素）、通关演出是否已经出现「重新开始」。 */
export interface HitContext {
  readonly shiftY: number;
  readonly winReady: boolean;
}

export function learnInputAt(
  game: Game,
  ctx: HitContext,
  x: number,
  y: number,
  popups: PopupRects = LEARN_POPUPS,
): LearnAction | null {
  const layout = game.layout;
  if (contains(restartButton(layout), x, y)) return { k: "restart" };
  switch (game.state) {
    case "revive":
      if (contains(popups.primary, x, y)) return { k: "revive" };
      if (contains(popups.secondary, x, y)) return { k: "giveUp" };
      return null;
    case "won":
      return ctx.winReady && contains(popups.win, x, y) ? { k: "restart" } : null;
    case "failed":
      return contains(popups.single, x, y) ? { k: "restart" } : null;
    case "pick":
      if (contains(cancelBar(layout), x, y)) return { k: "cancelPick" };
      return carAt(game, ctx, x, y);
    case "playing":
    case "reaction": {
      // 第六车位：点车位行的第 6 格（没开放、这次尝试还没领过）。
      if (game.toolsLeft("sixth") > 0 && contains(layout.docks[5] as (typeof layout.docks)[number], x, y))
        return { k: "tool", tool: "sixth" };
      if (contains(layout.tools[0] as (typeof layout.tools)[number], x, y)) return { k: "tool", tool: "pick" };
      if (contains(layout.tools[1] as (typeof layout.tools)[number], x, y)) return { k: "tool", tool: "shuffle" };
      if (contains(layout.tools[2] as (typeof layout.tools)[number], x, y)) return { k: "toggleFast" };
      return carAt(game, ctx, x, y);
    }
  }
}

function carAt(game: Game, ctx: HitContext, x: number, y: number): GameInput | null {
  const car = queueCars(game).find((box) => contains({ ...box, y: box.y - ctx.shiftY }, x, y));
  return car === undefined ? null : { k: "tapCar", id: car.id };
}
