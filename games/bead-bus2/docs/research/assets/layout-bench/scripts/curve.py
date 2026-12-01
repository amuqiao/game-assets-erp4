# Loss-descent curves from candidate traces (best-so-far loss per evaluation), with a linear extrapolation to loss 0.
import json, os, sys
d = json.load(open(sys.argv[1] if len(sys.argv) > 1 else "results.json"))
SIZES = ["s17x18", "s24x28", "s30x32", "s38x42", "s38x52"]
CK = [1, 10, 20, 30, 40, 50, 60]
print("| 尺寸 | 带轨迹候选数 | " + " | ".join(f"第{c}次" for c in CK) + " | 后 30 次斜率/次 | 外推到 0 所需评估（中位） | 后 30 次无下降的候选 |")
print("|---|---|" + "---|" * len(CK) + "---|---|---|")
for s in SIZES:
    curves = []
    for u in d["units"]:
        if u.get("size") != s or not u.get("admit", {}).get("ok"): continue
        for c in u["candidates"]:
            if c["status"] != "BUILT" or "trace" not in c: continue
            best, cur, out = None, None, {}
            for ev, start, op, acc, reason, loss in c["trace"]:
                if loss is not None and (best is None or loss < best): best = loss
                out[ev] = best
            last = None; series = []
            for e in range(1, 61):
                if e in out: last = out[e]
                series.append(last)
            if series[0] is None: continue
            curves.append(series)
    if not curves: print(f"| {s} | 0 |"); continue
    avg = [sum(c[e - 1] for c in curves) / len(curves) for e in CK]
    slopes, need, flat = [], [], 0
    for c in curves:
        sl = (c[29] - c[59]) / 30
        slopes.append(sl)
        if c[59] == 0: need.append(60)
        elif sl <= 0: flat += 1; need.append(float("inf"))
        else: need.append(60 + c[59] / sl)
    need.sort(); med = need[len(need) // 2]
    print(f"| {s} | {len(curves)} | " + " | ".join(f"{v:.2f}" for v in avg) + f" | {sum(slopes)/len(slopes):.3f} | {'∞' if med == float('inf') else round(med)} | {flat}/{len(curves)} |")
