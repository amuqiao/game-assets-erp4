// 行驶与离场的尾迹采样（`car.trail`）：每隔几个 tick 在车的当前位置留一个点，之后淡出。只管采样与过期，怎么画由形象决定。
import type { Game, Theme } from "../../../src/shared/index.ts";
import type { Fx } from "../learn/fx.ts";

export interface TrailDot {
  readonly x: number;
  readonly y: number;
  readonly born: number;
  readonly color: number;
}

export class TrailTracker {
  dots: TrailDot[] = [];
  private readonly sampled = new Map<string, number>();

  reset(): void {
    this.dots = [];
    this.sampled.clear();
  }

  /** 采样此刻在行驶 / 离场的车，并丢掉过期的点。 */
  update(game: Game, fx: Fx, theme: Theme, colorOf: (carId: string) => number): void {
    const now = fx.now;
    const slot = theme.slots["car.trail"];
    const interval = slot.params.intervalTicks as number;
    for (const id of game.session.carIds()) {
      const rec = fx.get("car.trail", id);
      if (rec === undefined || (rec.state !== "drive" && rec.state !== "depart")) continue;
      const at = game.presenter.carPoint(id);
      if (at === null || (now - rec.start) % interval !== 0 || this.sampled.get(id) === now) continue;
      this.sampled.set(id, now);
      this.dots.push({ x: at.x / 10, y: at.y / 10, born: now, color: colorOf(game.session.car(id).color) });
    }
    this.dots = this.dots.filter((dot) => now - dot.born < slot.durTicks);
  }
}
