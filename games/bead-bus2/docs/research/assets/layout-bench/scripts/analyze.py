# Aggregate results.json into tables printed as Markdown fragments (pasted into report.md by hand).
import json, os, statistics as st, sys
B = os.path.dirname(os.path.abspath(__file__))
d = json.load(open(os.path.join(B, sys.argv[1] if len(sys.argv)>1 else "results.json")))
U = d["units"]
SIZES = ["s17x18", "s24x28", "s30x32", "s38x42", "s38x52"]
LAY = ["peel_round_robin", "peel_cluster", "peel_seeded"]
SHORT = {"peel_round_robin": "round_robin", "peel_cluster": "cluster", "peel_seeded": "seeded"}
def size_of(u): return u["png"].split("/")[-1].split("_")[0] if "/" in u["png"] else u["png"].split("_")[0]
def title_of(u): return os.path.basename(u["png"])[:-4].split("_", 1)[1]
def pct(xs, p):
    xs = sorted(xs)
    if not xs: return float("nan")
    k = (len(xs) - 1) * p; f = int(k); c = min(f + 1, len(xs) - 1)
    return xs[f] + (xs[c] - xs[f]) * (k - f)
def mean(xs): return sum(xs) / len(xs) if xs else float("nan")
def f(x, n=2): return "—" if x is None or x != x else f"{x:.{n}f}"
ok = [u for u in U if u.get("admit", {}).get("ok")]
bad = [u for u in U if not u.get("admit", {}).get("ok")]
print("units", len(U), "ok", len(ok), "bad", len(bad))
for u in bad: print("BAD", json.dumps(u, ensure_ascii=False)[:400])
def cands(size, lay):
    return [(u, c) for u in ok if u["size"] == size and u["layout"] == lay for c in u["candidates"]]
def units(size, lay): return [u for u in ok if u["size"] == size and u["layout"] == lay]

print("\n## 总表")
print("| 尺寸 | 策略 | 组数 | 候选数 | 构造成功 | 快档到达率 | 平均损失 | 平均基础损失 | 平均评估次数 | 平均加难接受步 | 每候选耗时均值 s | 精测命中（选中） | 选中读数精确 | base_blind 全 0 |")
print("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|")
for s in SIZES:
    for l in LAY:
        cs = cands(s, l); us = units(s, l)
        built = [c for _, c in cs if c["status"] == "BUILT"]
        reached = sum(c["reached"] for c in built)
        hits = sum(1 for u in us if u["picked"] and u["picked"]["hit"])
        exact = sum(1 for u in us if u["picked"] and u["picked"]["readings_exact"])
        bb = all(c["base_blind"] == 0 for c in built)
        print(f"| {s} | {SHORT[l]} | {len(us)} | {len(cs)} | {len(built)} | {reached}/{len(built)} | {f(mean([c['loss'] for c in built]))} | {f(mean([c['base_loss'] for c in built]))} | {f(mean([c['evaluations'] for _, c in cs]),1)} | {f(mean([c['accepted_steps'] for c in built]),1)} | {f(mean([c['build_ms'] for _, c in cs])/1000)} | {hits}/{len(us)} | {exact}/{len(us)} | {'是' if bb else '否'} |")

print("\n## 每画作 × 策略：选中候选的精测损失（种子1/种子2）与快档最好损失")
print("| 尺寸 | 画作 | N | 车 | 目标(种子1) | " + " | ".join(SHORT[l] for l in LAY) + " |")
print("|---|---|---|---|---|---|---|---|")
for s in SIZES:
    titles = sorted({title_of(u) for u in ok if u["size"] == s})
    for t in titles:
        row = []
        first = None
        for l in LAY:
            cell = []
            for u in sorted([u for u in ok if u["size"] == s and title_of(u) == t and u["layout"] == l], key=lambda u: u["seed"]):
                first = first or u
                p = u["picked"]
                cell.append("失败" if p is None else (f"**{p['loss']:.2f}✓**" if p["hit"] else f"{p['loss']:.2f}"))
            row.append(" / ".join(cell))
        a = first["admit"]; tg = a["targets"]
        print(f"| {s} | {t} | {a['n']} | {a['cars']} | d{tg['dock_pressure']} s{tg['safe_share']} c{tg['critical']} | " + " | ".join(row) + " |")

print("\n## 结构：基础关与终关")
print("| 尺寸 | 策略 | 基础关每列色数 | 基础关同色跨列数 | 终关每列色数 | 终关同色跨列数 | 基础关列长极差 |")
print("|---|---|---|---|---|---|---|")
for s in SIZES:
    for l in LAY:
        built = [c for _, c in cands(s, l) if c["status"] == "BUILT"]
        g = lambda k, sub: [c[k][sub] for c in built if c[k][sub] is not None]
        rng = [max(c["base_struct"]["lengths"]) - min(c["base_struct"]["lengths"]) for c in built]
        print(f"| {s} | {SHORT[l]} | {f(mean(g('base_struct','colors_per_col_mean')))} | {f(mean(g('base_struct','span_mean_multi')))} | {f(mean(g('final_struct','colors_per_col_mean')))} | {f(mean(g('final_struct','span_mean_multi')))} | {f(mean(rng),1)} |")

print("\n## 基础关有多易（按尺寸，三策略合并）")
print("| 尺寸 | 目标 dock 均值 | 基础 dock 均值 | 终 dock 均值 | 目标 safe 均值 | 基础 safe 均值 | 终 safe 均值 | 目标 critical 均值 | 基础 critical 均值 | 终 critical 均值 | 基础损失 | 终损失 | 接受步均值 |")
print("|---|---|---|---|---|---|---|---|---|---|---|---|---|")
for s in SIZES:
    rows = [(u, c) for u in ok if u["size"] == s for c in u["candidates"] if c["status"] == "BUILT"]
    tg = lambda m: mean([u["admit"]["targets"][m] for u, _ in rows])
    br = lambda m: mean([c["base_readings"][m] for _, c in rows if c["base_readings"] and c["base_readings"][m] is not None])
    fr = lambda m: mean([c["readings"][m] for _, c in rows if c["readings"][m] is not None])
    print(f"| {s} | {f(tg('dock_pressure'))} | {f(br('dock_pressure'))} | {f(fr('dock_pressure'))} | {f(tg('safe_share'),3)} | {f(br('safe_share'),3)} | {f(fr('safe_share'),3)} | {f(tg('critical'))} | {f(br('critical'))} | {f(fr('critical'))} | {f(mean([c['base_loss'] for _, c in rows]))} | {f(mean([c['loss'] for _, c in rows]))} | {f(mean([c['accepted_steps'] for _, c in rows]),1)} |")

print("\n## 终关各项偏离方向（按尺寸：每个指标 hard/easy/on 计数）")
for s in SIZES:
    cnt = {}
    for u in ok:
        if u["size"] != s: continue
        for c in u["candidates"]:
            if c["status"] != "BUILT": continue
            for t in c["terms"]: cnt[(t["metric"], t["direction"])] = cnt.get((t["metric"], t["direction"]), 0) + 1
    print(s, {f"{k[0]}:{k[1]}": v for k, v in sorted(cnt.items())})

print("\n## 撤回原因合计（按尺寸 × 策略）")
for s in SIZES:
    for l in LAY:
        tot = {}
        for _, c in cands(s, l):
            for k, v in (c.get("retractions") or {}).items(): tot[k] = tot.get(k, 0) + v
        ops = {}
        for _, c in cands(s, l):
            for o in c.get("accepted_ops") or []: ops[o] = ops.get(o, 0) + 1
        print(s, SHORT[l], tot, "accepted ops", dict(sorted(ops.items())))

print("\n## 问题清单")
for u in U:
    if u.get("timeout") or u.get("error"): print("UNIT", u["png"], u["layout"], u["seed"], "timeout" if u.get("timeout") else u["error"][-500:])
for u in ok:
    if u["fail_code"]: print("FAIL", title_of(u), u["layout"], u["seed"], u["fail_code"])
    for c in u["candidates"]:
        if c["status"] != "BUILT": print("CAND", title_of(u), u["layout"], u["seed"], c["index"], c["status"], c.get("detail"))
        elif c["violations"]: print("VIOL", title_of(u), u["layout"], u["seed"], c["index"], c["violations"])
        elif c["base_blind"] != 0: print("BLIND", title_of(u), u["layout"], u["seed"], c["index"], c["base_blind"])
        if c.get("measured") and c["measured"]["status"] != "SOLVED": print("MEAS", title_of(u), u["layout"], u["seed"], c["index"], c["measured"]["status"])
        if c.get("measured") and c["measured"]["status"] == "SOLVED":
            r = c["measured"]["readings"]
            unk = [k for k in ["dock_pressure", "safe_share", "critical"] if r[k] is None]
            if unk: print("MEAS-UNKNOWN", title_of(u), u["layout"], u["seed"], c["index"], unk)
            q = c["readings"]
            diff = {k: (q[k], r[k]) for k in ["dock_pressure", "safe_share", "critical"] if q[k] != r[k]}
            if diff: print("QUICK!=PRECISE", title_of(u), u["layout"], u["seed"], c["index"], diff)
    if u["picked"] and not u["picked"]["readings_exact"]: print("INEXACT", title_of(u), u["layout"], u["seed"])

print("\n## 性能")
print("| 尺寸 | 每候选构造 p50 s | p95 s | 每次评估均摊 p50 ms | p95 ms | 精测 p50 s | p95 s | 精测次数 | 选中读数精确 | 单组总耗时 p95 s |")
print("|---|---|---|---|---|---|---|---|---|---|")
for s in SIZES:
    cs = [c for u in ok if u["size"] == s for c in u["candidates"]]
    bm = [c["build_ms"] / 1000 for c in cs]
    per = [c["build_ms"] / c["evaluations"] for c in cs]
    mm = [c["measure_ms"] / 1000 for c in cs if c.get("measure_ms") is not None]
    ex = [u for u in ok if u["size"] == s]
    exact = sum(1 for u in ex if u["picked"] and u["picked"]["readings_exact"])
    tm = [u["total_ms"] / 1000 for u in ex]
    print(f"| {s} | {f(pct(bm,.5))} | {f(pct(bm,.95))} | {f(pct(per,.5),1)} | {f(pct(per,.95),1)} | {f(pct(mm,.5))} | {f(pct(mm,.95))} | {len(mm)} | {exact}/{len(ex)} | {f(pct(tm,.95),1)} |")
print("\n## 按策略的每候选耗时 p50/p95 s")
for s in SIZES:
    print(s, {SHORT[l]: (f(pct([c['build_ms']/1000 for _, c in cands(s, l)], .5)), f(pct([c['build_ms']/1000 for _, c in cands(s, l)], .95))) for l in LAY})
print("\n## 种子间：同画作同策略，两种子选中损失")
