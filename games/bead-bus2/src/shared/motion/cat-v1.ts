// 原件由 ERP4 维护；游戏端仅同步字节一致的锁定副本。
// 画笔坐标向下为正，宿主负责节点、布局、绘制调度与生命周期。
export interface CatPen {
  clear(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  bezierCurveTo(ax: number, ay: number, bx: number, by: number, x: number, y: number): void;
  stroke(ink: string, width: number): void;
  disk(x: number, y: number, radius: number, ink: string): void;
  panel(x: number, y: number, width: number, height: number, radius: number, ink: string): void;
}

export function validInk(value: unknown): value is string {
  return typeof value === "string" && value.length === 7 && /^#[0-9a-fA-F]{6}$/.test(value);
}

function withOpacity(ink: string, opacity: number) {
  if (!validInk(ink)) throw Error("Invalid departure ink");
  return (
    ink +
    Math.round(255 * opacity)
      .toString(16)
      .padStart(2, "0")
  );
}

// 纯表现时间，不作为关卡读取、输入锁或游戏结算的依据。
export const departureSpec = {
  exitSeconds: 0.52,
  loopSeconds: 1.44,
} as const;

function ease(t: number) {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

export class DepartureMotion {
  private elapsed = 0;
  private exitTime: number | null = null;
  private canceled = false;

  ready() {
    if (this.exitTime === null) this.exitTime = 0;
  }

  cancel() {
    this.canceled = true;
  }

  advance(seconds: number) {
    if (!Number.isFinite(seconds) || seconds < 0) throw Error("Invalid departure delta");
    if (this.canceled) return;
    this.elapsed += seconds;
    if (this.exitTime !== null) this.exitTime += seconds;
  }

  get frame() {
    const p = this.exitTime === null ? 0 : Math.min(1, this.exitTime / departureSpec.exitSeconds);
    // 每半轮镜像同一扑。像素先向上躲过爪尖，再从两耳上方飞到另一侧。
    const half = departureSpec.loopSeconds / 2;
    const phase = (this.elapsed / half) % 2;
    const right = phase < 1;
    const t = phase % 1;
    const paw = ease((t - 0.05) / 0.18) * (1 - ease((t - 0.26) / 0.28));
    const arc = Math.PI * ease(t);
    const look = (right ? 1 : -1) * Math.cos(arc);
    const up = Math.sin(arc);
    return {
      done: this.canceled || p === 1,
      ready: this.exitTime !== null,
      elapsed: this.elapsed,
      opacity: 1 - p * p,
      look,
      up,
      dotX: 44 * look,
      dotY: -11 - 32 * up,
      leftPaw: right ? 0 : paw,
      rightPaw: right ? paw : 0,
    };
  }
}

// 猫趴在一条短线上，左右爪用同一条曲线镜像。坐标向下为正。
function paw(g: CatPen, side: number, reach: number, ink: string) {
  const x = side * (29 + reach * 12);
  const y = 15 - reach * 25;
  g.moveTo(side * 21, 21);
  g.bezierCurveTo(side * 23, 16, x - side * 8, y + 4, x - side * 6, y);
  g.bezierCurveTo(x - side * 4, y - 7, x + side * 7, y - 6, x + side * 7, y + 2);
  g.bezierCurveTo(x + side * 7, y + 6, side * 36, 21, side * 34, 21);
  g.stroke(ink, 3.5);
}

export function drawCat(g: CatPen, f: DepartureMotion["frame"], color: string) {
  g.clear();
  const ink = withOpacity(color, f.opacity);

  // 鼻尖和耳朵稍微跟着视线转，爪子仍贴住下沿。
  const look = f.look;
  const turn = 2 * look;
  g.moveTo(-50, 21);
  g.lineTo(50, 21);
  g.moveTo(-21, 19);
  g.bezierCurveTo(-27, 12, -26, 1, -22 + turn, -6);
  g.lineTo(-21 + turn, -21);
  g.bezierCurveTo(-21 + turn, -25, -18 + turn, -25, -7 + turn, -14);
  g.bezierCurveTo(-4 + turn, -15, 4 + turn, -15, 7 + turn, -14);
  g.bezierCurveTo(18 + turn, -25, 21 + turn, -25, 21 + turn, -21);
  g.lineTo(22 + turn, -6);
  g.bezierCurveTo(26, 1, 27, 12, 21, 19);
  g.stroke(ink, 3.5);
  paw(g, -1, f.leftPaw, ink);
  paw(g, 1, f.rightPaw, ink);

  const eyeY = 4 - 5 * f.up;
  for (const x of [-10, 10]) g.disk(x + look * 4, eyeY, 2.6, ink);
  g.moveTo(turn - 5, 9);
  g.bezierCurveTo(turn - 5, 12, turn - 1, 13, turn, 9);
  g.bezierCurveTo(turn + 1, 13, turn + 5, 12, turn + 5, 9);
  g.stroke(ink, 2.5);
}

export function drawPixel(g: CatPen, frame: DepartureMotion["frame"], ink: string) {
  const color = withOpacity(ink, frame.opacity);
  g.clear();
  g.panel(0, 0, 7, 7, 1.5, color);
}
