// 根据留存的白线追车稿重建。所有时间由宿主传入，模板不读取时钟或游戏状态。
import type { CatPen } from "./cat-v1.ts";

const cycle = 0.56;
const ground = 23;

// 支撑段脚尖沿地面后移；摆动段收腿前送。两腿错半拍，轮流接住身体。
function foot(elapsed: number, offset: number, anchor: number) {
  const phase = (elapsed / cycle + offset) % 1;
  if (phase < 0.59) return { x: anchor - 4 + (phase / 0.59) * 8, y: ground };
  const swing = (phase - 0.59) / 0.41;
  return { x: anchor + 4 - swing * 8, y: ground - Math.sin(Math.PI * swing) * 4.2 };
}

function wheel(g: CatPen, x: number, ink: string) {
  const r = 5.3;
  g.moveTo(x + r, 17.7);
  g.bezierCurveTo(x + r, 24.8, x - r, 24.8, x - r, 17.7);
  g.bezierCurveTo(x - r, 10.6, x + r, 10.6, x + r, 17.7);
  g.stroke(ink, 3);
  g.disk(x, 17.7, 1.1, ink);
}

function bus(g: CatPen, elapsed: number, ink: string) {
  // 车轮接地，车厢独立轻轻弹动。
  const y = -0.65 * (1 + Math.sin((elapsed / cycle) * Math.PI * 4));
  g.moveTo(-57, 16 + y);
  g.lineTo(-64, 13 + y);
  g.lineTo(-64, 3 + y);
  g.bezierCurveTo(-64, -2 + y, -60, -6 + y, -58, -10 + y);
  g.lineTo(-53, -19 + y);
  g.bezierCurveTo(-51, -23 + y, -47, -24 + y, -42, -24 + y);
  g.lineTo(-7, -24 + y);
  g.bezierCurveTo(4, -24 + y, 10, -18 + y, 10, -7 + y);
  g.lineTo(10, 10 + y);
  g.bezierCurveTo(10, 14 + y, 8, 16 + y, 6, 16 + y);
  g.stroke(ink, 3.4);
  g.moveTo(-41, 17 + y);
  g.lineTo(-7, 17 + y);
  g.stroke(ink, 3.4);

  // 左侧驾驶窗与两扇圆角乘客窗，简笔画保留完整中空轮廓。
  g.moveTo(-56, -3 + y);
  g.lineTo(-49, -16 + y);
  g.lineTo(-41, -16 + y);
  g.lineTo(-41, -3 + y);
  g.lineTo(-56, -3 + y);
  g.stroke(ink, 2.7);
  for (const x of [-29, -9]) {
    g.moveTo(x - 5, -16 + y);
    g.lineTo(x + 3, -16 + y);
    g.bezierCurveTo(x + 6, -16 + y, x + 6, -13 + y, x + 6, -10 + y);
    g.lineTo(x + 6, -7 + y);
    g.bezierCurveTo(x + 6, -3 + y, x + 4, -3 + y, x + 1, -3 + y);
    g.lineTo(x - 4, -3 + y);
    g.bezierCurveTo(x - 7, -3 + y, x - 7, -6 + y, x - 7, -8 + y);
    g.lineTo(x - 7, -12 + y);
    g.bezierCurveTo(x - 7, -15 + y, x - 7, -16 + y, x - 5, -16 + y);
    g.stroke(ink, 2.6);
  }
  g.moveTo(-27, -25 + y);
  g.lineTo(-27, -30 + y);
  g.bezierCurveTo(-27, -32 + y, -19, -32 + y, -19, -30 + y);
  g.lineTo(-19, -25 + y);
  g.stroke(ink, 2.4);
  g.disk(-62, 7 + y, 1.5, ink);
  wheel(g, -49, ink);
  wheel(g, 0, ink);
}

function puppy(g: CatPen, elapsed: number, ink: string) {
  const angle = ((elapsed % cycle) / cycle) * Math.PI * 2;
  const shoulder = 0.7 * Math.sin(angle * 2);
  const hip = 0.7 * Math.sin(angle * 2 - 0.55);
  const ear = 1.2 * Math.sin(angle - 0.45);
  const front = foot(elapsed, 0, 41);
  const rear = foot(elapsed, 0.5, 57);

  // 背线接到头顶，耳朵稍晚跟随身体。鼻、眼与头部共用同一高度。
  g.moveTo(42, 1 + shoulder);
  g.bezierCurveTo(40, -4 + shoulder, 36, -4 + shoulder, 35, 0 + shoulder);
  g.bezierCurveTo(34, 1 + shoulder, 31, 1 + shoulder, 31, 4 + shoulder);
  g.bezierCurveTo(31, 7 + shoulder, 35, 8 + shoulder, 39, 8 + shoulder);
  g.bezierCurveTo(41, 13 + shoulder, 46, 14 + shoulder, 52, 13 + hip);
  g.bezierCurveTo(59, 13 + hip, 62, 9 + hip, 60, 4 + hip);
  g.bezierCurveTo(57, 0 + hip, 52, 1 + hip, 49, 1 + shoulder);
  g.stroke(ink, 2.05);

  g.moveTo(41, 1 + shoulder);
  g.bezierCurveTo(40, -5 + shoulder, 44, -7 + shoulder, 48, -4 + shoulder + ear);
  g.bezierCurveTo(50, -1 + shoulder + ear, 47, 2 + shoulder, 44, 2 + shoulder);
  g.stroke(ink, 2.05);
  g.disk(31.1, 3.1 + shoulder, 1.2, ink);
  g.disk(37, 1 + shoulder, 0.9, ink);
  g.moveTo(35.5, 6 + shoulder);
  g.bezierCurveTo(37, 7 + shoulder, 39, 7 + shoulder, 40, 6 + shoulder);
  g.stroke(ink, 1.15);

  // 腿的起点随身体起伏，落地端用固定地平线，避免整只狗上下漂移。
  g.moveTo(43, 11 + shoulder);
  g.bezierCurveTo(42, 15 + shoulder, front.x + 2, front.y - 3, front.x, front.y);
  g.lineTo(front.x - 2, front.y);
  g.stroke(ink, 2);
  g.moveTo(57, 11 + hip);
  g.bezierCurveTo(55, 16 + hip, rear.x - 2, rear.y - 3, rear.x, rear.y);
  g.lineTo(rear.x - 2, rear.y);
  g.stroke(ink, 2);

  const tail = 1.5 * Math.sin(angle - 0.7);
  g.moveTo(60, 5 + hip);
  g.bezierCurveTo(66, 6 + hip, 68, 1 + tail, 66, -2 + tail);
  g.stroke(ink, 2);
}

/** 画布原点在画面中心，向下为正。淡出透明度由宿主写入 ink。 */
export function drawPuppy(g: CatPen, elapsed: number, ink: string): void {
  if (!Number.isFinite(elapsed) || elapsed < 0) throw new Error("Invalid puppy motion elapsed");
  if (!/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(ink)) throw new Error("Invalid puppy motion ink");
  g.clear();
  // 先取周期内时间，长等待不会积累几何误差。
  const time = elapsed % cycle;
  bus(g, time, ink);
  puppy(g, time, ink);
  const stride = (time / cycle) * 8;
  const alpha = ink.length === 9 ? Number.parseInt(ink.slice(7), 16) : 255;
  for (let i = 0; i < 16; i++) {
    const x = -62 + ((i * 8 + stride) % 128);
    const edge = Math.min(1, (x + 62) / 8, (66 - x) / 8);
    const shade =
      ink.slice(0, 7) +
      Math.round(alpha * edge)
        .toString(16)
        .padStart(2, "0");
    g.panel(x, 32, 1.5, 1.5, 0.35, shade);
  }
}
