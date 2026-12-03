// RS-13 汇总：读 run.sh 合并出的 runs.jsonl，写逐关平表 levels.csv，并把各汇总表（Markdown）打到 stdout。
// 用法（仓库根目录）：node games/bead-bus2/docs/research/assets/mechanism-density/analyze.mjs <输出目录>
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const out = process.argv[2];
if (out === undefined) throw new Error("usage: analyze.mjs <out dir>");
const rows = readFileSync(resolve(out, "runs.jsonl"), "utf8")
  .split("\n")
  .filter((l) => l !== "")
  .map((l) => JSON.parse(l));

const KINDS = ["freeze", "pair", "mystery", "tunnel"];
const OVERLAYS = ["none", "light", "medium", "heavy"];
const SPECS = ["easy", "regular", "hard"];
const TEACH = ["teach-freeze", "teach-mystery", "teach-tunnel", "teach-pair"];

// 一关一行（口径见 RS-13 §2）。
const flat = rows.map((r) => {
  const b = r.build;
  const a = r.attributes;
  const picked = b?.picked_start ?? null;
  const baseStep = b === null || picked === null ? null : b.base.find((s) => s.start === picked && s.wins !== null);
  const quota = b?.quota_picked ?? null;
  const teach = r.spec.startsWith("teach-");
  const n = teach ? 1 : (quota?.slots ?? null);
  return {
    artwork: r.title,
    size: r.size,
    cars: b?.cars ?? null,
    spec: r.spec,
    overlay: r.overlay,
    seed: r.seed,
    state: r.state,
    fail_code: r.failure?.code ?? null,
    n,
    quota,
    mech_freeze: a?.mech_freeze ?? null,
    mech_pair: a?.mech_pair ?? null,
    mech_mystery: a?.mech_mystery ?? null,
    mech_tunnel: a?.mech_tunnel ?? null,
    mech_total: a?.mech_total ?? null,
    density: a === null ? null : a.mech_total / a.cars,
    short_placed: a === null || n === null ? null : a.mech_total < n,
    mechanism_short: b?.mechanism_short ?? null,
    starts: b?.starts ?? null,
    base_l2: baseStep == null ? null : baseStep.wins / baseStep.games,
    precise_l2: r.win_rate,
    spec_hit: a?.spec_hit ?? null,
    direction: r.direction,
    evaluations: b?.evaluations ?? null,
    cpu_s: r.cpu_ms / 1000,
    mech_level: a?.mech_level ?? null,
    teach_ok: a?.teach_ok ?? null,
  };
});

const cols = [
  "artwork",
  "size",
  "cars",
  "spec",
  "overlay",
  "seed",
  "state",
  "fail_code",
  "n",
  "mech_freeze",
  "mech_pair",
  "mech_mystery",
  "mech_tunnel",
  "mech_total",
  "density",
  "short_placed",
  "mechanism_short",
  "starts",
  "base_l2",
  "precise_l2",
  "spec_hit",
  "direction",
  "evaluations",
  "cpu_s",
  "mech_level",
  "teach_ok",
];
const cell = (v) => (v === null || v === undefined ? "" : typeof v === "number" ? String(Math.round(v * 1000) / 1000) : String(v));
writeFileSync(
  resolve(out, "levels.csv"),
  `${cols.join(",")}\n${flat.map((f) => cols.map((c) => cell(f[c])).join(",")).join("\n")}\n`,
);

const q = (xs, p) => {
  const s = xs.filter((x) => x !== null).sort((a, b) => a - b);
  if (s.length === 0) return null;
  return s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))];
};
const f2 = (v) => (v === null ? "—" : v.toFixed(2));
const f1 = (v) => (v === null ? "—" : v.toFixed(1));
const pct = (a, b) => (b === 0 ? "—" : `${a}/${b}（${Math.round((100 * a) / b)}%）`);
const table = (head, body) =>
  [`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...body.map((r) => `| ${r.join(" | ")} |`)].join(
    "\n",
  );
const print = (title, text) => console.log(`\n### ${title}\n\n${text}`);
const ok = (xs) => xs.filter((f) => f.state === "SUCCEEDED");

// 1. 16 组：命中、偏易 / 偏难、失败、SHORT、评估次数、CPU。
const groups = [...SPECS.flatMap((s) => OVERLAYS.map((o) => [s, o])), ...TEACH.map((t) => [t, "none"])];
const big = flat.filter((f) => f.size !== "s17x18");
print(
  "按组（24×28 及以上）",
  table(
    ["规格", "叠加", "关数", "命中", "偏易", "偏难", "失败（码）", "有 SHORT 起点", "评估 p50", "CPU p50 / max（s）"],
    groups.map(([s, o]) => {
      const g = big.filter((f) => f.spec === s && f.overlay === o);
      const done = ok(g);
      const codes = [...new Set(g.filter((f) => f.state !== "SUCCEEDED").map((f) => f.fail_code))].join("、");
      return [
        s,
        o,
        g.length,
        pct(done.filter((f) => f.spec_hit).length, g.length),
        done.filter((f) => f.direction === "偏易").length,
        done.filter((f) => f.direction === "偏难").length,
        `${g.length - done.length}${codes === "" ? "" : `（${codes}）`}`,
        g.filter((f) => (f.mechanism_short ?? 0) > 0).length,
        q(
          g.map((f) => f.evaluations),
          0.5,
        ),
        `${f1(q(
          g.map((f) => f.cpu_s),
          0.5,
        ))} / ${f1(q(
          g.map((f) => f.cpu_s),
          1,
        ))}`,
      ];
    }),
  ),
);

// 2. 各密度档：名额、实际密度、少放。
const dens = { light: [0.05, 0.08], medium: [0.09, 0.12], heavy: [0.13, 0.18] };
print(
  "各密度档的名额与实际密度（成功出关的关，24×28 及以上，三个难度合并）",
  table(
    [
      "档",
      "目标密度",
      "关数",
      "名额 n 均值（min–max）",
      "n = 0",
      "实际个数均值（min–max）",
      "实际密度均值（min–max）",
      "实际密度落在档内",
      "少放的关",
      "少放个数合计 / 名额合计",
    ],
    ["light", "medium", "heavy"].map((o) => {
      const g = ok(big.filter((f) => f.overlay === o && !f.spec.startsWith("teach-")));
      const ns = g.map((f) => f.n);
      const ts = g.map((f) => f.mech_total);
      const ds = g.map((f) => f.density);
      const [lo, hi] = dens[o];
      const inBand = g.filter((f) => f.density >= lo - 1e-9 && f.density <= hi + 1e-9).length;
      const sumN = ns.reduce((s, x) => s + x, 0);
      const sumT = ts.reduce((s, x) => s + x, 0);
      const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
      return [
        o,
        `[${lo}, ${hi}]`,
        g.length,
        `${f1(mean(ns))}（${Math.min(...ns)}–${Math.max(...ns)}）`,
        ns.filter((x) => x === 0).length,
        `${f1(mean(ts))}（${Math.min(...ts)}–${Math.max(...ts)}）`,
        `${mean(ds).toFixed(3)}（${Math.min(...ds).toFixed(3)}–${Math.max(...ds).toFixed(3)}）`,
        pct(inBand, g.length),
        pct(g.filter((f) => f.short_placed).length, g.length),
        `${sumN - sumT} / ${sumN}`,
      ];
    }),
  ),
);

// 3. 各机制：分到的名额与实际摆上的个数（叠加档，成功出关的关）。
const overlaid = ok(big.filter((f) => f.overlay !== "none" && !f.spec.startsWith("teach-")));
print(
  "各机制分到 / 摆上（叠加档合计，成功出关的关）",
  table(
    ["机制", "分到名额", "摆上", "摆上率", "每关摆上个数分布（0/1/2/3/≥4）"],
    KINDS.map((k) => {
      const want = overlaid.reduce((s, f) => s + f.quota[k], 0);
      const got = overlaid.reduce((s, f) => s + f[`mech_${k}`], 0);
      const hist = [0, 0, 0, 0, 0];
      for (const f of overlaid) hist[Math.min(4, f[`mech_${k}`])]++;
      return [k, want, got, want === 0 ? "—" : `${Math.round((100 * got) / want)}%`, hist.join(" / ")];
    }),
  ),
);
print(
  "各机制按档的分到 / 摆上",
  table(
    ["档", ...KINDS],
    ["light", "medium", "heavy"].map((o) => {
      const g = overlaid.filter((f) => f.overlay === o);
      return [
        o,
        ...KINDS.map((k) => `${g.reduce((s, f) => s + f[`mech_${k}`], 0)} / ${g.reduce((s, f) => s + f.quota[k], 0)}`),
      ];
    }),
  ),
);

// 4. 按尺寸 × 档：车数、名额、密度、少放。
const sizes = [...new Set(big.map((f) => f.size))].sort();
print(
  "按尺寸 × 档（成功出关的关，三个难度合并）",
  table(
    ["尺寸", "车数范围", "light n / 实际", "medium n / 实际", "heavy n / 实际", "少放关（light/medium/heavy）"],
    sizes.map((sz) => {
      const g = ok(big.filter((f) => f.size === sz && !f.spec.startsWith("teach-")));
      const cars = g.map((f) => f.cars);
      const cellOf = (o) => {
        const h = g.filter((f) => f.overlay === o);
        const m = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
        return h.length === 0 ? "—" : `${f1(m(h.map((f) => f.n)))} / ${f1(m(h.map((f) => f.mech_total)))}`;
      };
      const shorts = ["light", "medium", "heavy"]
        .map((o) => g.filter((f) => f.overlay === o && f.short_placed).length)
        .join(" / ");
      return [sz, `${Math.min(...cars)}–${Math.max(...cars)}`, cellOf("light"), cellOf("medium"), cellOf("heavy"), shorts];
    }),
  ),
);

// 5. 各难度 × 档：基础关（摆机制后、加难前）快测 L2 胜率与精测胜率。
const tiers = { easy: [0.8, 0.95], regular: [0.5, 0.75], hard: [0.25, 0.45] };
print(
  "基础关快测 L2（交出起点，64 局）与精测 L2 胜率",
  table(
    ["规格", "叠加", "关数", "基础关 min / p25 / p50 / max", "基础关低于档下限", "精测 p50", "命中"],
    SPECS.flatMap((s) =>
      OVERLAYS.map((o) => {
        const g = ok(big.filter((f) => f.spec === s && f.overlay === o));
        const bs = g.map((f) => f.base_l2);
        return [
          s,
          o,
          g.length,
          `${f2(q(bs, 0))} / ${f2(q(bs, 0.25))} / ${f2(q(bs, 0.5))} / ${f2(q(bs, 1))}`,
          pct(g.filter((f) => f.base_l2 !== null && f.base_l2 < tiers[s][0]).length, g.length),
          f2(q(
            g.map((f) => f.precise_l2),
            0.5,
          )),
          pct(g.filter((f) => f.spec_hit).length, g.length),
        ];
      }),
    ),
  ),
);

// 6. easy 按尺寸与档的基础关胜率（可达性：加难只会更难，基础关已低于 0.80 的起点 easy 必然不可达）。
print(
  "easy：按尺寸 × 档的基础关快测 L2（各关值，逗号分隔）与命中",
  table(
    ["尺寸", ...OVERLAYS.map((o) => `${o} 基础关`), ...OVERLAYS.map((o) => `${o} 命中`)],
    sizes.map((sz) => {
      const g = big.filter((f) => f.size === sz && f.spec === "easy");
      return [
        sz,
        ...OVERLAYS.map((o) =>
          g
            .filter((f) => f.overlay === o)
            .map((f) => (f.base_l2 === null ? "×" : f.base_l2.toFixed(2)))
            .join(", "),
        ),
        ...OVERLAYS.map((o) => {
          const h = g.filter((f) => f.overlay === o);
          return `${h.filter((f) => f.spec_hit).length}/${h.length}`;
        }),
      ];
    }),
  ),
);

// 7. 教学关：按尺寸。
print(
  "教学关（teach-*）按尺寸",
  table(
    ["尺寸", "关数", "成功", "命中", "teach_ok", "mech_total = 1", "有 SHORT 起点", "失败码"],
    [...new Set(flat.map((f) => f.size))].sort().map((sz) => {
      const g = flat.filter((f) => f.size === sz && f.spec.startsWith("teach-"));
      const done = ok(g);
      return [
        sz,
        g.length,
        done.length,
        done.filter((f) => f.spec_hit).length,
        done.filter((f) => f.teach_ok).length,
        done.filter((f) => f.mech_total === 1).length,
        g.filter((f) => (f.mechanism_short ?? 0) > 0).length,
        [...new Set(g.filter((f) => f.state !== "SUCCEEDED").map((f) => `${f.spec}:${f.fail_code}`))].join("、") || "—",
      ];
    }),
  ),
);
print(
  "教学关按机制",
  table(
    ["规格", "关数", "成功", "命中", "teach_ok", "有 SHORT 起点"],
    TEACH.map((t) => {
      const g = flat.filter((f) => f.spec === t);
      const done = ok(g);
      return [
        t,
        g.length,
        done.length,
        done.filter((f) => f.spec_hit).length,
        done.filter((f) => f.teach_ok).length,
        g.filter((f) => (f.mechanism_short ?? 0) > 0).length,
      ];
    }),
  ),
);

// 8. 耗时按档与尺寸。
print(
  "单关 CPU 秒 p50 / max（含构造与精测，24×28 及以上，三个难度合并）",
  table(
    ["尺寸", ...OVERLAYS],
    [...sizes, "全部"].map((sz) => [
      sz,
      ...OVERLAYS.map((o) => {
        const g = big.filter((f) => (sz === "全部" || f.size === sz) && f.overlay === o && !f.spec.startsWith("teach-"));
        const cs = g.map((f) => f.cpu_s);
        return `${f1(q(cs, 0.5))} / ${f1(q(cs, 1))}`;
      }),
    ]),
  ),
);
const total = flat.reduce((s, f) => s + f.cpu_s, 0);
console.log(`\n合计 ${flat.length} 关，CPU ${(total / 60).toFixed(1)} 分钟；失败 ${flat.filter((f) => f.state !== "SUCCEEDED").length} 关。`);
