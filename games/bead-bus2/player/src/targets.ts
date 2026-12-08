// 命中区（B2-0009 §2）：参考像素里的一个点 → 一个输入。车的命中区就是它此刻画的位置；能不能发由规则判定
// （`Game.tapRefusal`，与求解器同一条 `canDispatch`），点了不能发的车给「不行」反馈，所以命中区不另做判定。
import { carHalf, contains, type Game, type GameInput } from "../../src/shared/index.ts";
import { POPUP_PRIMARY, POPUP_SECONDARY, POPUP_SINGLE, RESTART_BUTTON } from "./layout.ts";

const TOOLS = ["pick", "shuffle", "sixth"] as const;

/** 列中（队列位置 < 版面的 rows.shown）的车 id 与此刻的矩形（参考像素）。 */
export function queueCars(game: Game): { id: string; x: number; y: number; w: number; h: number }[] {
  const s = game.session;
  const half = carHalf(game.layout);
  return s.columns.flatMap((column) =>
    column.slice(0, game.layout.rows.shown).flatMap((id) => {
      const at = game.presenter.carPoint(id);
      if (at === null) return [];
      return [{ id, x: (at.x - half.w) / 10, y: (at.y - half.h) / 10, w: half.w / 5, h: half.h / 5 }];
    }),
  );
}

/** 点 (x, y)（参考像素）对应的输入；不对应任何东西为 null。 */
export function inputAt(game: Game, x: number, y: number): GameInput | null {
  if (contains(RESTART_BUTTON, x, y)) return { k: "restart" };
  switch (game.state) {
    case "revive":
      if (contains(POPUP_PRIMARY, x, y)) return { k: "revive" };
      if (contains(POPUP_SECONDARY, x, y)) return { k: "giveUp" };
      return null;
    case "won":
    case "failed":
      return contains(POPUP_SINGLE, x, y) ? { k: "restart" } : null;
    case "playing":
    case "pick":
    case "reaction": {
      const tool = game.layout.tools.findIndex((r) => contains(r, x, y));
      if (tool >= 0) return { k: "tool", tool: TOOLS[tool] as (typeof TOOLS)[number] };
      const car = queueCars(game).find((r) => contains(r, x, y));
      return car === undefined ? null : { k: "tapCar", id: car.id };
    }
  }
}
