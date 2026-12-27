// 测试用网格：安静的铺满背景与闭合描边的透明角色。

/** 明度接近的四色拼块（5×5 一块）：安静、合格的背景（B2-0017）。 */
export function calmBackdropGrid(width = 38, height = 52): { width: number; height: number; rows: string[] } {
  const rows = Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => "jouq"[(Math.floor(x / 5) + 2 * Math.floor(y / 5)) % 4]).join(""),
  );
  return { width, height, rows };
}

/**
 * 透明底上一个有闭合黑描边的 Q 版小人（B2-0017）：椭圆身子，上半肤色、下半红衣，两只 2×2 黑眼各带 1 格白高光。
 * 宽 `width`、高 `height` 格，四周各留 2 格空。
 */
export function outlinedSpriteGrid(width = 28, height = 44): { width: number; height: number; rows: string[] } {
  const [w, h] = [width - 4, height - 4];
  const inside = (x: number, y: number) => {
    const [u, v] = [(x - w / 2 + 0.5) / (w / 2), (y - h / 2 + 0.5) / (h / 2)];
    return u * u + v * v <= 1;
  };
  const eye = (x: number, y: number) => y >= 12 && y <= 13 && ((x >= 7 && x <= 8) || (x >= w - 9 && x <= w - 8));
  const body = Array.from({ length: h }, (_, y) =>
    Array.from({ length: w }, (_, x) => {
      if (!inside(x, y)) return ".";
      const edge = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ].some(([dx, dy]) => !inside(x + (dx as number), y + (dy as number)));
      if (edge) return "a";
      if (eye(x, y)) return y === 12 && (x === 7 || x === w - 9) ? "f" : "a";
      return y > h * 0.55 ? "j" : "r";
    }).join(""),
  );
  const pad = ".".repeat(width);
  return { width, height, rows: [pad, pad, ...body.map((r) => `..${r}..`), pad, pad] };
}
