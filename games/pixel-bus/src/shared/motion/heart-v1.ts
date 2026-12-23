import type { CatPen } from "./cat-v1.ts";

// 独立的笑脸小巴。心形按像素排列，弹跳、车轮与眨眼共用显式时间。
export function drawHeart(g: CatPen, elapsed: number, ink: string): void {
  if (!Number.isFinite(elapsed) || elapsed < 0) throw new Error("Invalid heart motion time");
  const t = elapsed % 2.4;
  const phase = (t / 2.4) * Math.PI * 2;
  const hop = Math.max(0, Math.sin(phase)) ** 2;
  const lift = -3 * hop;
  const tilt = Math.sin(phase * 2) * 0.035 * hop;
  const cos = Math.cos(tilt);
  const sin = Math.sin(tilt);
  const point = (x: number, y: number): [number, number] => [x * cos - y * sin, x * sin + y * cos + lift];
  const move = (x: number, y: number) => g.moveTo(...point(x, y));
  const line = (x: number, y: number) => g.lineTo(...point(x, y));
  const curve = (a: number, b: number, c: number, d: number, x: number, y: number) =>
    g.bezierCurveTo(...point(a, b), ...point(c, d), ...point(x, y));
  g.clear();

  // 圆润的车身在轮胎上方收笔，保持轮廓简洁。
  move(-33, 16);
  curve(-40, 16, -43, 12, -42, 5);
  line(-38, -9);
  curve(-36, -17, -31, -21, -23, -21);
  line(29, -21);
  curve(37, -21, 41, -16, 41, -8);
  line(41, 9);
  curve(41, 14, 38, 16, 32, 16);
  move(-16, 16);
  line(15, 16);
  g.stroke(ink, 3.5);

  move(-35, 1);
  line(-32, -9);
  curve(-31, -12, -30, -13, -26, -13);
  line(-10, -13);
  curve(-6, -13, -5, -11, -5, -7);
  line(-4, 1);
  line(-35, 1);
  for (const x of [5, 22]) {
    move(x, -9);
    curve(x, -12, x + 1, -13, x + 4, -13);
    curve(x + 8, -13, x + 9, -12, x + 9, -9);
    line(x + 9, 0);
    curve(x + 9, 3, x + 8, 4, x + 4, 4);
    curve(x + 1, 4, x, 3, x, 0);
    line(x, -9);
  }
  g.stroke(ink, 2.5);

  // 眨眼只改变眼形，脸留在前窗内部。
  const blink = t > 1.88 && t < 2.04;
  for (const x of [-27, -13]) {
    if (blink) {
      move(x - 2, -5);
      curve(x - 1, -8, x + 1, -8, x + 2, -5);
      g.stroke(ink, 1.6);
    } else g.disk(...point(x, -6), 1.5, ink);
  }
  move(-23, -4);
  curve(-22, -1, -19, 0, -17, -4);
  g.stroke(ink, 1.7);
  for (const x of [-26, 24]) {
    const y = 17;
    const r = 7;
    const c = r * 0.5522847498;
    move(x + r, y);
    curve(x + r, y + c, x + c, y + r, x, y + r);
    curve(x - c, y + r, x - r, y + c, x - r, y);
    curve(x - r, y - c, x - c, y - r, x, y - r);
    curve(x + c, y - r, x + r, y - c, x + r, y);
    g.stroke(ink, 3);
    g.disk(...point(x, y), 1.5, ink);
  }
  g.disk(...point(-37, 8), 1.7, ink);
  g.disk(...point(34, 8), 1.5, ink);

  // 预览时刻已有可见的心；呼吸只缩放像素尺寸，不靠突然显隐。
  const heart = ["0110110", "1111111", "1111111", "0111110", "0011100", "0001000"];
  const cell = 2.1 + Math.sin(phase) * 0.12;
  const heartY = -30 - hop * 2;
  for (let row = 0; row < heart.length; row += 1) {
    const pixels = heart[row];
    if (pixels === undefined) continue;
    for (let col = 0; col < pixels.length; col += 1) {
      if (pixels[col] === "1")
        g.panel((col - 3) * cell, heartY + (row - 2.5) * cell, cell - 0.28, cell - 0.28, 0.2, ink);
    }
  }

  const drift = ((t / 2.4) * 40) % 10;
  for (let i = -7; i <= 6; i += 1) {
    const x = i * 10 + drift;
    const size = 3 * Math.max(0, Math.min(1, (67 - Math.abs(x)) / 9));
    if (size > 0) g.panel(x, 34, size, size, 0.7, ink);
  }
  move(52, -4);
  line(60 + Math.sin(phase) * 2, -4);
  g.stroke(ink, 2.4);
}
