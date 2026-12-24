import { distribution, type GridProfile } from "../src/server/art/review/profile.ts";

const metrics = [
  ["mean", "平均行色"],
  ["poor", "≤3 色行"],
  ["half", "单色占半行"],
  ["halfRun", "最长连续占半行"],
  ["turnover", "行间换色量"],
] as const;
const fixed = (n: number) => Number(n.toFixed(2));
const pct = (n: number | null) => (n === null ? "未标注" : (100 * n).toFixed(1) + "%");
export function gridReport(p: GridProfile, refs: GridProfile[]) {
  const group = refs.filter((r) => r.width === p.width && r.height === p.height);
  const summary = metrics
    .map(([key, label]) => {
      const limits = group.length
        ? distribution(group.map((v) => v[key]))
            .map(fixed)
            .join(" / ")
        : "无同尺寸参考";
      return `<li>${label} <strong>${fixed(p[key])}</strong>　<small>${limits}</small></li>`;
    })
    .join("");
  const bars = p.rows
    .map((r, i) => {
      const parts = r.blocks
        .map(
          ([rgb, n]) =>
            `<span style="width:${(n * 100) / p.width}%;background:#${rgb.toString(16).padStart(6, "0")}"></span>`,
        )
        .join("");
      return `<div style="display:grid;grid-template-columns:2em 1fr 9em;align-items:center;gap:8px;font:12px/1.35 monospace"><b>${i + 1}</b><div style="display:flex;background:#eee;height:12px">${parts}</div><span>${r.colors} / ${r.singletons} / ${r.peak} / ${r.empty} / ${i ? r.change : "–"}</span></div>`;
    })
    .join("");
  const s = p.subject;
  return `<details class="evidence"><summary>逐行颜色与主体 · 平均 ${fixed(p.mean)} 色 · 连续占半行 ${p.halfRun} 行</summary><p>成图读数与同尺寸参考 ${group.length} 张的 P10 / P50 / P90，供诊断使用。</p><ul>${summary}</ul><p>${s ? `已复核掩码 · 主体占画布 ${pct(s.area)}，核心 ${pct(s.core)}，外沿明暗分离 ${pct(s.contrast)}（不代表描边闭合）` : "无已复核掩码，主体与轮廓未测"}</p><p>自上而下，每行按用量排序，灰底为空格。右侧依次为至少两格的色数、单格色数、最大色格数、空格数、相比上行重新分配的格数。</p>${bars}</details>`;
}
