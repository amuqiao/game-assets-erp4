// 离线复核用原格，不按当前调色板重映射历史成图。逐行有效色与 p3 一致，空格单列。
import type { RgbaImage } from "@erp4/sdk/png";
import { rgbToLab } from "../color.ts";
import { HARD_EDGE_LIGHTNESS } from "../style.ts";

function longest(flags: boolean[]) {
  let run = 0,
    best = 0;
  for (const flag of flags) {
    run = flag ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return best;
}

export function distribution(values: number[]) {
  if (!values.length) throw Error("Empty reference group");
  const sorted = values.slice().sort((a, b) => a - b);
  return [0.1, 0.5, 0.9].map((q) => {
    const i = q * (sorted.length - 1),
      a = sorted[Math.floor(i)] as number;
    return a + ((sorted[Math.ceil(i)] as number) - a) * (i - Math.floor(i));
  });
}

// 人工标注或分层真值。0 背景、1 主体、2 主体内的识别核心；不把中心矩形充当主体。
// 只量主体边界明暗分离，不能据此推定描边存在或闭合。
function silhouette({ width: w, height: h, data }: RgbaImage, mask: readonly string[]) {
  if (mask.length !== h || mask.some((row) => row.length !== w || /[^012]/.test(row)))
    throw Error("Invalid silhouette mask dimensions or labels");
  const labels = mask.join("");
  const light = Array.from(
    labels,
    (_, i) => rgbToLab(data[4 * i] as number, data[4 * i + 1] as number, data[4 * i + 2] as number)[0],
  );
  let area = 0,
    core = 0,
    edges = 0,
    distinct = 0;
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] === "0") continue;
    if (!data[4 * i + 3]) throw Error("Empty foreground cell");
    area++;
    if (labels[i] === "2") core++;
    const visit = (j: number) => {
      if (labels[j] !== "0") return;
      edges++;
      if (!data[4 * j + 3] || Math.abs((light[i] as number) - (light[j] as number)) >= HARD_EDGE_LIGHTNESS) distinct++;
    };
    if (i % w) visit(i - 1);
    if ((i + 1) % w) visit(i + 1);
    if (i >= w) visit(i - w);
    if (i + w < w * h) visit(i + w);
  }
  if (!edges) throw Error("Mask needs foreground and background");
  return { area: area / labels.length, core: core ? core / labels.length : null, contrast: distinct / edges };
}

export function measureGrid(img: RgbaImage, mask?: readonly string[]) {
  const { width, height, data } = img;
  const rows = [];
  let previous = new Map<number, number>();
  for (let y = 0; y < height; y++) {
    const counts = new Map<number, number>();
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + x);
      const rgb = data[i + 3]
        ? ((data[i] as number) << 16) + ((data[i + 1] as number) << 8) + (data[i + 2] as number)
        : -1;
      counts.set(rgb, (counts.get(rgb) ?? 0) + 1);
    }
    // 直方图总变差乘行宽，单位为格。只反映配额变化，不反映同一行内的排列。
    let change = 0;
    for (const [k, n] of previous) change += Math.max(0, n - (counts.get(k) ?? 0));
    previous = counts;
    const blocks = [...counts].filter(([rgb]) => rgb >= 0).sort((a, b) => b[1] - a[1]);
    const colors = blocks.filter(([, n]) => n >= 2).length;
    rows.push({
      colors,
      singletons: blocks.length - colors,
      peak: blocks[0]?.[1] ?? 0,
      change,
      empty: counts.get(-1) ?? 0,
      blocks,
    });
  }
  const half = rows.map((r) => r.peak * 2 >= width);
  return {
    width,
    height,
    rows,
    mean: rows.reduce((n, r) => n + r.colors, 0) / height,
    poor: rows.filter((r) => r.colors <= 3).length,
    half: half.filter(Boolean).length,
    halfRun: longest(half),
    turnover: rows.reduce((n, r) => n + r.change, 0) / Math.max(1, height - 1),
    subject: mask ? silhouette(img, mask) : null,
  };
}
export type GridProfile = ReturnType<typeof measureGrid>;
