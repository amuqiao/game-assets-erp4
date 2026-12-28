import { paletteColor } from "../../../src/shared/core/palette.ts";
import { sizePreset } from "../../../src/shared/sizes.ts";
import { el } from "./library.ts";

export interface Analysis {
  beads: number;
  regions: number;
  largest: number;
  singles: number;
  single_cells: number[];
  threshold: number;
  pairs: { a: string; b: string; delta_e: number }[];
}
function tally(cells: string) {
  const counts = new Map<string, number>();
  for (const key of cells) if (key !== ".") counts.set(key, (counts.get(key) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}
const percent = (n: number, total: number) => (total ? `${Number(((100 * n) / total).toFixed(1))}%` : "—");
function figure(value: string) {
  const n = document.createElement("b");
  n.textContent = value;
  return n;
}
function colorMark(key: string) {
  const mark = document.createElement("i");
  mark.style.backgroundColor = paletteColor(key).hex;
  mark.title = key + " · " + paletteColor(key).title;
  return mark;
}
export function highlight(key?: string, y?: number) {
  for (const b of document.querySelectorAll(".tracked")) b.classList.remove("tracked");
  if (key && key !== ".") {
    for (const group of ["palette", "swatches", "usageList"]) {
      el(group).querySelector(`[data-key="${key}"]`)?.classList.add("tracked");
    }
  }
  if (y !== undefined) el("strips").children[y]?.classList.add("tracked");
}
export function showReadings(
  rows: string[],
  analysis: Analysis,
  choose: (key: string) => void,
  focus: (key?: string, y?: number) => void,
  replace: (from: string, to: string) => boolean,
) {
  const all = rows.join(""),
    counts = new Map(tally(all)),
    W = rows[0]?.length ?? 0,
    H = rows.length;
  const { beads, regions, largest, singles, threshold, pairs } = analysis;
  el("usageList").replaceChildren();
  el("countLabel").textContent = `用色统计 · ${counts.size} 色 · ${beads} 格`;
  for (const [key, n] of counts) {
    const c = paletteColor(key);
    const swatch = document.createElement("button"),
      line = document.createElement("button");
    for (const button of [swatch, line]) {
      button.dataset.key = key;
      button.title = `${key} · ${c.title}　${n} 格，占有色格 ${percent(n, beads)}`;
      button.onclick = () => choose(key);
      button.onpointerenter = () => focus(key);
      button.onpointerleave = () => focus();
    }
    swatch.style.backgroundColor = c.hex;
    const bar = document.createElement("span"),
      fill = colorMark(key);
    fill.style.width = percent(n, beads);
    bar.append(fill);
    line.append(colorMark(key), key + " " + c.title, bar, figure(String(n)), figure(percent(n, beads)));
    el("usageList").append(line);
    el("swatches").append(swatch);
  }
  const delta = el("delta");
  delta.replaceChildren();
  const note = document.createElement("p");
  note.textContent = pairs.length
    ? `每两种颜色的 ΔE₀₀ 须 ≥ ${threshold}。数值越小越相似。显示未达标的色对，全部通过时只列最接近的一对。`
    : "不足两色，无法比较色差。";
  delta.append(note);
  if (pairs.some((p) => p.delta_e < threshold)) note.textContent += "替换全部同色格，有选区时只改选区。可撤销。";
  for (const { a, b, delta_e: d } of pairs) {
    const line = document.createElement("div"),
      label = document.createElement("strong");
    label.textContent = (d < threshold ? "未通过 " : "通过 ") + d.toFixed(2);
    line.append(colorMark(a), a + " " + paletteColor(a).title, colorMark(b), b + " " + paletteColor(b).title, label);
    line.classList.toggle("fail", d < threshold);
    line.onpointerenter = () => focus(a + b);
    line.onpointerleave = () => focus();
    delta.append(line);
    if (d < threshold) {
      const actions = document.createElement("section");
      for (const [from, to] of [
        [a, b],
        [b, a],
      ] as const) {
        const button = document.createElement("button");
        button.textContent = `将 ${from} 换为 ${to}`;
        button.title = `${paletteColor(from).title} → ${paletteColor(to).title}，全图有 ${counts.get(from)} 格源色`;
        button.onclick = () => {
          if (!replace(from, to)) el("message").textContent = "选区中没有这种颜色，请调整或取消选区。";
        };
        actions.append(button);
      }
      delta.append(actions);
    }
  }
  el("strips").replaceChildren();
  // bead-pixgen 离线稿中的逐行提示仅对该档满幅图有参考意义，不参与准入。
  const reference = sizePreset("s38x52");
  const guide = W === reference.width && H === reference.height && beads === W * H;
  const minCount = 3,
    minKinds = 3,
    maxPercent = 60;
  let flagged = 0;
  let kinds = 0,
    segments = 0;
  for (const [y, row] of rows.entries()) {
    const colors = tally(row);
    const n = [...row].filter((c, x) => c !== "." && c !== row[x - 1]).length;
    kinds += colors.length;
    segments += n;
    const line = document.createElement("div"),
      strip = document.createElement("span");
    for (const [key, count] of colors) {
      const mark = colorMark(key);
      mark.style.width = (100 * count) / W + "%";
      strip.append(mark);
    }
    const share = ((colors[0]?.[1] ?? 0) * 100) / W;
    const enough = colors.filter(([, count]) => count >= minCount).length;
    const thin = guide && enough < minKinds,
      flat = guide && share > maxPercent;
    if (thin || flat) {
      line.classList.add("warn");
      flagged++;
    }
    line.title = `Y ${y} · ${n} 段　` + colors.map(([k, m]) => `${k} × ${m}`).join("　");
    if (thin) line.title += " · 满 " + minCount + " 格的颜色仅 " + enough + " 种";
    if (flat) line.title += " · 主色超过 " + maxPercent + "%";
    line.append("Y" + y, strip, figure(colors.length + " 色"), figure(Math.round(share) + "%"));
    line.onpointerenter = () => focus(undefined, y);
    line.onpointerleave = () => focus();
    el("strips").append(line);
  }
  const hints = el("rowHints");
  hints.hidden = !flagged;
  hints.textContent = flagged
    ? `橙线标记 ${flagged} 行，满 ${minCount} 格的颜色不足 ${minKinds} 种，或主色超过 ${maxPercent}%。仅供观察。`
    : "";
  el("rowLabel").textContent = `逐行用色 · ${H} 行`;
  el("measures").replaceChildren();
  const stats = {
    用色: counts.size,
    每行色数: +(kinds / H).toFixed(2),
    "最小 ΔE₀₀": pairs[0]?.delta_e.toFixed(2) ?? "—",
    每行色段: +(segments / H).toFixed(2),
    四邻色块: regions,
    最大色块: Number(((100 * largest) / all.length).toFixed(2)) + "%",
    孤立格: singles,
    "色号 a+b": Number(((100 * ((counts.get("a") ?? 0) + (counts.get("b") ?? 0))) / all.length).toFixed(2)) + "%",
  };
  for (const [name, v] of Object.entries(stats)) {
    const cell = document.createElement("span"),
      value = document.createElement("b");
    value.textContent = String(v);
    cell.append(name, value);
    el("measures").append(cell);
  }
}
