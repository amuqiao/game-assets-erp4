// 静态背景烤成纹理：木桌面、拼豆板（含钉阵）、工作台边缘与车道。画一次、之后只是图片，不必每帧重放几千条命令
// （Phaser 对不变的 Graphics 推荐的做法是 `generateTexture`，但它要渲染器，Phaser.HEADLESS 的测试里没有，所以直接用
// Canvas 2D 画到离屏画布，再 `textures.addCanvas` 交给场景）。坐标是参考像素，乘渲染倍数 `k` 后画进纹理。
import type Phaser from "phaser";
import { type Rect, STAGE_SIZE } from "../../../src/shared/index.ts";
import { lerpColor } from "../learn/draw-util.ts";
import { INK, PEG, shade, tint, WOOD_DARK } from "./props.ts";

let counter = 0;

const css = (color: number, alpha = 1): string =>
  `rgba(${(color >> 16) & 0xff},${(color >> 8) & 0xff},${color & 0xff},${alpha})`;

/** 圆角矩形路径。 */
function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fillRound(
  ctx: CanvasRenderingContext2D,
  color: number,
  alpha: number,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.fillStyle = css(color, alpha);
  roundRect(ctx, x, y, w, h, r);
  ctx.fill();
}

function disc(ctx: CanvasRenderingContext2D, color: number, alpha: number, x: number, y: number, r: number): void {
  ctx.fillStyle = css(color, alpha);
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

function line(
  ctx: CanvasRenderingContext2D,
  color: number,
  alpha: number,
  width: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): void {
  ctx.strokeStyle = css(color, alpha);
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}

function rect(
  ctx: CanvasRenderingContext2D,
  color: number,
  alpha: number,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  ctx.fillStyle = css(color, alpha);
  ctx.fillRect(x, y, w, h);
}

/** 把 `draw` 画的内容烤成一张纹理，`origin` 是它在舞台上的左上角（参考像素）；返回纹理键。 */
function bake(
  scene: Phaser.Scene,
  k: number,
  origin: { x: number; y: number },
  size: { w: number; h: number },
  draw: (ctx: CanvasRenderingContext2D) => void,
): string {
  const key = `workshop-bake-${counter++}`;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(size.w * k);
  canvas.height = Math.ceil(size.h * k);
  const ctx = canvas.getContext("2d");
  if (ctx === null) throw new Error("workshop: 2d canvas is not available");
  ctx.scale(k, k);
  ctx.translate(-origin.x, -origin.y);
  draw(ctx);
  scene.textures.addCanvas(key, canvas);
  return key;
}

/** 木桌面：横向木板、接缝、木纹与几个木节；上下略暗。 */
export function bakeTable(scene: Phaser.Scene, k: number, base: number): string {
  return bake(scene, k, { x: 0, y: 0 }, { w: STAGE_SIZE.width, h: STAGE_SIZE.height }, (ctx) => {
    const plank = 74;
    for (let i = 0; i * plank < STAGE_SIZE.height; i++) {
      const y = i * plank;
      rect(
        ctx,
        lerpColor(base, i % 2 === 0 ? 0xffffff : 0x000000, 0.035 + 0.025 * ((i * 7) % 3)),
        1,
        0,
        y,
        STAGE_SIZE.width,
        plank,
      );
      rect(ctx, 0xffffff, 0.12, 0, y, STAGE_SIZE.width, 1.2);
      rect(ctx, 0x000000, 0.22, 0, y + plank - 1.6, STAGE_SIZE.width, 1.6);
      rect(ctx, 0x000000, 0.16, 40 + ((i * 131) % 300), y, 1.5, plank);
      for (let j = 0; j < 7; j++) {
        const yy = y + 8 + ((i * 13 + j * 29) % 56);
        const x0 = (i * 53 + j * 97) % STAGE_SIZE.width;
        line(ctx, 0x000000, 0.055, 1, x0, yy, x0 + 60 + ((j * 37) % 120), yy + (j % 2 === 0 ? 1.5 : -1.5));
      }
      if (i % 4 === 1) {
        const kx = 60 + ((i * 71) % 270);
        ctx.strokeStyle = css(0x000000, 0.09);
        ctx.lineWidth = 1.2;
        for (const [rx, ry] of [
          [13, 6],
          [7, 3],
        ] as const) {
          ctx.beginPath();
          ctx.ellipse(kx, y + 38, rx, ry, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }
    rect(ctx, 0x000000, 0.1, 0, 0, STAGE_SIZE.width, 6);
    rect(ctx, 0x000000, 0.12, 0, STAGE_SIZE.height - 8, STAGE_SIZE.width, 8);
  });
}

/** 拼豆板：奶油色底板 + 规则的小凸点钉阵（`pic` 是珠子格区域，`cell` 是格边长）；纹理比板四周多留 10 像素画阴影。 */
export function bakePlate(scene: Phaser.Scene, k: number, plate: Rect, pic: Rect, cell: number, panel: number): string {
  const m = 10;
  return bake(scene, k, { x: plate.x - m, y: plate.y - m }, { w: plate.w + 2 * m, h: plate.h + 2 * m }, (ctx) => {
    fillRound(ctx, 0x000000, 0.22, plate.x + 1, plate.y + 5, plate.w, plate.h, 13);
    fillRound(ctx, shade(panel, 0.14), 1, plate.x, plate.y, plate.w, plate.h, 13);
    fillRound(ctx, panel, 1, plate.x + 2, plate.y + 2, plate.w - 4, plate.h - 4.5, 11);
    fillRound(ctx, 0xffffff, 0.35, plate.x + 4, plate.y + 3, plate.w - 8, 3, 1.5);
    const cols = Math.round(pic.w / cell);
    const rows = Math.round(pic.h / cell);
    const r = Math.max(1, cell * 0.15);
    for (let row = 0; row < rows; row++)
      for (let col = 0; col < cols; col++) {
        const x = pic.x + (col + 0.5) * cell;
        const y = pic.y + (row + 0.5) * cell;
        disc(ctx, shade(PEG, 0.12), 1, x, y + r * 0.2, r);
        disc(ctx, PEG, 1, x, y, r);
        if (cell >= 9) disc(ctx, tint(PEG, 0.6), 1, x - r * 0.3, y - r * 0.3, r * 0.3);
      }
  });
}

/** 工作台边缘（托盘位下方的一条横木，留 6 个灯座）与车道（满载的车从这里被推去熨烫台，两端各一把熨斗）。 */
export function bakeRail(
  scene: Phaser.Scene,
  k: number,
  docks: readonly Rect[],
  lane: Rect,
  y0: number,
  y1: number,
): string {
  return bake(scene, k, { x: 0, y: y0 }, { w: STAGE_SIZE.width, h: y1 - y0 }, (ctx) => {
    const dock0 = docks[0] as Rect;
    const railY = dock0.y + dock0.h + 2;
    const W = STAGE_SIZE.width;
    fillRound(ctx, 0x000000, 0.2, 4, railY + 3, W - 8, 11, 5);
    fillRound(ctx, shade(WOOD_DARK, 0.1), 1, 4, railY, W - 8, 11, 5);
    rect(ctx, tint(WOOD_DARK, 0.25), 1, 8, railY + 1, W - 16, 1.6);
    for (const d of docks) disc(ctx, INK, 0.85, d.x + d.w / 2, railY + 5.5, 4.4);
    fillRound(ctx, 0x6b4423, 0.5, 0, lane.y + 4, W, lane.h - 8, 8);
    rect(ctx, 0x000000, 0.13, 0, lane.y + 4, W, 3);
    const mid = lane.y + lane.h / 2;
    for (let x = 36; x < W - 30; x += 16) rect(ctx, 0xfff3dc, 0.4, x, mid - 1, 8, 2);
    for (const side of [-1, 1] as const) {
      // 指向离场方向的小箭头，再往外是熨斗（钢底板 + 红把手）。
      const cx = side < 0 ? 40 : W - 40;
      ctx.fillStyle = css(0xfff3dc, 0.55);
      ctx.beginPath();
      ctx.moveTo(cx + 9 * side, mid);
      ctx.lineTo(cx - 4 * side, mid - 7);
      ctx.lineTo(cx - 4 * side, mid + 7);
      ctx.closePath();
      ctx.fill();
      const ix = side < 0 ? 13 : W - 13;
      ctx.save();
      ctx.translate(ix, mid + 1);
      ctx.scale(-side, 1);
      ctx.strokeStyle = css(0xd9534f);
      ctx.lineWidth = 1.6;
      roundRect(ctx, -6, -7, 9, 4, 2);
      ctx.stroke();
      ctx.fillStyle = css(0xc8cdd3);
      ctx.beginPath();
      ctx.moveTo(-8, 3);
      ctx.lineTo(-8, -2);
      ctx.lineTo(1, -2.5);
      ctx.lineTo(6, 0);
      ctx.lineTo(9, 3);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  });
}
