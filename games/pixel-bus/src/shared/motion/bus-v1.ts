import type { CatPen } from "./cat-v1.ts";

// 静态模板的局部坐标向下为正。宿主拥有时钟、淡出和画布生命周期。
export function drawBus(g: CatPen, elapsed: number, ink: string): void {
  if (!Number.isFinite(elapsed) || elapsed < 0) throw new Error("Invalid bus motion time");
  const t = elapsed % 1.8;
  const phase = (t / 1.8) * Math.PI * 2;
  const bounce = Math.sin(phase * 3) * 0.8;
  g.clear();
  const move = (x: number, y: number) => g.moveTo(x, y + bounce);
  const line = (x: number, y: number) => g.lineTo(x, y + bounce);
  const curve = (a: number, b: number, c: number, d: number, x: number, y: number) =>
    g.bezierCurveTo(a, b + bounce, c, d + bounce, x, y + bounce);

  // 左车头与略带棱角的车身，给前后轮留出开口。
  move(-43, 10);
  line(-46, 7);
  line(-46, -3);
  line(-35, -22);
  line(-30, -26);
  line(35, -26);
  line(43, -19);
  line(45, -12);
  line(45, 7);
  line(41, 10);
  line(38, 10);
  move(20, 10);
  line(-21, 10);
  move(-39, 10);
  line(-43, 10);
  g.stroke(ink, 2.5);

  // 前挡风玻璃和两扇侧窗，不承载动态文案。
  move(-39, -7);
  line(-29, -20);
  line(-16, -20);
  line(-16, -7);
  line(-39, -7);
  move(-6, -20);
  line(10, -20);
  line(10, -7);
  line(-6, -7);
  line(-6, -20);
  move(20, -20);
  line(36, -20);
  line(36, -7);
  line(20, -7);
  line(20, -20);
  g.stroke(ink, 2.1);

  for (const x of [-30, 29]) {
    const y = 12;
    const r = 7.8;
    const c = r * 0.5522847498;
    move(x + r, y);
    curve(x + r, y + c, x + c, y + r, x, y + r);
    curve(x - c, y + r, x - r, y + c, x - r, y);
    curve(x - r, y - c, x - c, y - r, x, y - r);
    curve(x + c, y - r, x + r, y - c, x + r, y);
    g.stroke(ink, 2.3);
    const angle = -phase * 4;
    g.moveTo(x + Math.cos(angle) * 1.8, y + bounce + Math.sin(angle) * 1.8);
    g.lineTo(x + Math.cos(angle) * 4, y + bounce + Math.sin(angle) * 4);
    g.stroke(ink, 1.6);
  }

  // 点列路面向右移，形成小巴向左开的感觉。两端用尺寸收束，避免突然跳点。
  const drift = ((t / 1.8) * 36) % 9;
  for (let i = -8; i <= 7; i += 1) {
    const x = i * 9 + drift;
    const size = 2.8 * Math.max(0, Math.min(1, (67 - Math.abs(x)) / 8));
    if (size > 0) g.panel(x, 32, size, size, 0.5, ink);
  }
  for (let i = 0; i < 3; i += 1) {
    const x = 50 + i * 5;
    const y = -16 + i * 8;
    const size = 1.8 + Math.sin(phase + i * 1.9) * 0.7;
    g.disk(x, y + bounce, size / 2, ink);
  }
}
