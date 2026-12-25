// 借鉴 MDN Canvas 绘图的坐标与覆盖语义。只解释受限 JSON，不执行脚本。
// https://developer.mozilla.org/en-US/docs/Web/API/Canvas_API/Tutorial/Drawing_shapes
import { z } from "@erp4/sdk";
import { PALETTE } from "../../../../shared/core/palette.ts";
import type { Grid } from "../../image.ts";
import { artSizeByKey, LAB_SIZES } from "../../sizes.ts";

const size = artSizeByKey(LAB_SIZES[0]);
const color = z.string().regex(new RegExp(`^[${PALETTE.map((p) => p.key).join("")}]$`));
const x = z
  .int()
  .min(0)
  .max(size.width - 1);
const y = z
  .int()
  .min(0)
  .max(size.height - 1);
const shape = z.strictObject({
  kind: z.enum(["RECT", "ELLIPSE", "LINE"]),
  color,
  x1: x,
  y1: y,
  x2: x,
  y2: y,
});
export const Drawing = z
  .strictObject({ background: color, shapes: z.array(shape).min(1).max(128) })
  .superRefine((p, ctx) => {
    p.shapes.forEach((s, i) => {
      if (s.kind !== "LINE" && (s.x1 > s.x2 || s.y1 > s.y2))
        ctx.addIssue({ code: "custom", path: ["shapes", i], message: "矩形与椭圆的起点须在终点左上方" });
    });
  });
export type Drawing = z.output<typeof Drawing>;

/** 后画覆盖先画。矩形和椭圆的边界均含两端，线段用最近格点采样。 */
export function drawCommands(drawing: Drawing): Grid {
  const cells = Array<string>(size.width * size.height).fill(drawing.background);
  const set = (x: number, y: number, color: string) => {
    cells[y * size.width + x] = color;
  };
  for (const s of drawing.shapes) {
    if (s.kind === "LINE") {
      const steps = Math.max(Math.abs(s.x2 - s.x1), Math.abs(s.y2 - s.y1));
      for (let n = 0; n <= steps; n++) {
        const t = steps === 0 ? 0 : n / steps;
        set(Math.round(s.x1 + t * (s.x2 - s.x1)), Math.round(s.y1 + t * (s.y2 - s.y1)), s.color);
      }
      continue;
    }
    const cx = (s.x1 + s.x2) / 2,
      cy = (s.y1 + s.y2) / 2,
      rx = (s.x2 - s.x1 + 1) / 2,
      ry = (s.y2 - s.y1 + 1) / 2;
    for (let y = s.y1; y <= s.y2; y++)
      for (let x = s.x1; x <= s.x2; x++)
        if (s.kind === "RECT" || ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) set(x, y, s.color);
  }
  return {
    width: size.width,
    height: size.height,
    rows: Array.from({ length: size.height }, (_, y) => cells.slice(y * size.width, (y + 1) * size.width).join("")),
  };
}

/** 免费示例只提供可重放的指令；生产执行只读取用户给定或模型返回的内容。 */
export const INSTRUCT_EXAMPLE: Drawing = {
  background: "G",
  shapes: [
    { kind: "RECT", color: "B", x1: 0, y1: 42, x2: 37, y2: 51 },
    { kind: "ELLIPSE", color: "w", x1: 27, y1: 2, x2: 34, y2: 9 },
    { kind: "ELLIPSE", color: "f", x1: 2, y1: 5, x2: 12, y2: 8 },
    { kind: "ELLIPSE", color: "a", x1: 9, y1: 14, x2: 28, y2: 44 },
    { kind: "RECT", color: "a", x1: 11, y1: 12, x2: 16, y2: 21 },
    { kind: "RECT", color: "a", x1: 22, y1: 12, x2: 27, y2: 21 },
    { kind: "ELLIPSE", color: "s", x1: 11, y1: 16, x2: 26, y2: 42 },
    { kind: "RECT", color: "s", x1: 12, y1: 14, x2: 15, y2: 20 },
    { kind: "RECT", color: "s", x1: 23, y1: 14, x2: 26, y2: 20 },
    { kind: "RECT", color: "a", x1: 13, y1: 23, x2: 16, y2: 26 },
    { kind: "RECT", color: "a", x1: 22, y1: 23, x2: 25, y2: 26 },
    { kind: "ELLIPSE", color: "Y", x1: 11, y1: 28, x2: 15, y2: 31 },
    { kind: "ELLIPSE", color: "Y", x1: 23, y1: 28, x2: 27, y2: 31 },
    { kind: "ELLIPSE", color: "w", x1: 15, y1: 33, x2: 24, y2: 40 },
    { kind: "RECT", color: "a", x1: 16, y1: 29, x2: 21, y2: 31 },
    { kind: "RECT", color: "K", x1: 4, y1: 39, x2: 9, y2: 46 },
    { kind: "RECT", color: "K", x1: 29, y1: 39, x2: 34, y2: 46 },
  ],
};
