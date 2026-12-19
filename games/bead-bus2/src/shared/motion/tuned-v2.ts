// 复用已锁定的画法。动作变速只调整循环时间，离场进度始终取自真实时钟。
import { type CatPen, DepartureMotion } from "./cat-v1.ts";
import type { Tuning } from "./config.ts";
import type { MotionTemplate } from "./manifest.ts";

export function tunedFrame(clock: DepartureMotion["frame"], tuning: Tuning) {
  const motion = new DepartureMotion();
  motion.advance(clock.elapsed * (tuning.speed / 100));
  const pose = motion.frame;
  const reach = tuning.amplitude / 100;
  return {
    ...pose,
    opacity: clock.opacity,
    ready: clock.ready,
    done: clock.done,
    leftPaw: pose.leftPaw * reach,
    rightPaw: pose.rightPaw * reach,
    dotY: pose.dotY - (reach - 1) * (20 + 8 * pose.up),
  };
}

// 车身随原本的悬挂相位起伏。路面、追车的小狗与猫的基线保持固定。
export function tunedPen(pen: CatPen, template: MotionTemplate, elapsed: number, tuning: Tuning): CatPen {
  const wave =
    template === "heart_bus"
      ? -3 * Math.max(0, Math.sin((elapsed * Math.PI * 2) / 2.4)) ** 2
      : template === "puppy_bus"
        ? -0.65 * (1 + Math.sin((elapsed * Math.PI * 4) / 0.56))
        : template === "line_bus"
          ? 0.8 * Math.sin((elapsed * Math.PI * 6) / 1.8)
          : 0;
  const offset = wave * (tuning.amplitude / 100 - 1);
  // puppy-v1 的车灯是车厢最后一笔。之后才画贴地车轮和小狗，不再叠加悬挂。
  let body = true;
  const y = (v: number) => v + (body ? offset : 0);
  return {
    clear: () => {
      body = true;
      pen.clear();
    },
    moveTo: (x, v) => pen.moveTo(x, y(v)),
    lineTo: (x, v) => pen.lineTo(x, y(v)),
    bezierCurveTo: (a, b, c, d, x, v) => pen.bezierCurveTo(a, y(b), c, y(d), x, y(v)),
    stroke: (ink, width) => pen.stroke(ink, (width * tuning.stroke) / 100),
    disk: (x, v, r, ink) => {
      pen.disk(x, y(v), r, ink);
      if (template === "puppy_bus") body = false;
    },
    panel: (x, v, w, h, r, ink) => pen.panel(x, v < 0 ? y(v) : v, w, h, r, ink),
  };
}
