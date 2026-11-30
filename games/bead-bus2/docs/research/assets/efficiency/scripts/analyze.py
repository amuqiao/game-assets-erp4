"""RS-05 tables from the unit JSONs written by driver.sh. Usage: python3 analyze.py <out-dir> > analysis.md"""
import glob
import json
import os
import sys

SIZES = ["s17x18", "s24x28", "s30x32", "s38x42", "s38x52"]


def q(xs, p):
    s = sorted(xs)
    return s[min(len(s) - 1, int(p * len(s)))] if s else None


def fmt(v, d=1):
    return "—" if v is None else f"{v:.{d}f}"


units = [json.load(open(f)) for f in sorted(glob.glob(os.path.join(sys.argv[1], "*.json")))]
for mode in ["admit", "direct"]:
    rows = [u for u in units if u["mode"] == mode]
    print(f"\n## {mode}\n")
    print("| 画作 | 准入 | 颜色 | 车 | 目标 | 命中 | 选中损失 | 选中精测 车位压力 / 关键步数 / 安全占比 / 可见贪心 / 盲发 | 结局 | 候选 BUILT / 说不清 | 快档到达 | 约束撤回 / 撤回总数 | 每候选 s 均值 | 每次评估 p50 / p95 ms | 单关总耗时 s |")
    print("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|")
    for u in rows:
        name = os.path.basename(u["png"]).removesuffix(".png")
        if u.get("admit") is not None and u["admit"].get("ok") is False:
            print(f"| {name} | 拒收：{u['admit']['detail']} | | | | | | | | | | | | | |")
            continue
        cands = u["candidates"]
        built = [c for c in cands if c["status"] == "BUILT"]
        unknown = [c for c in cands if c["status"] == "READINGS_UNKNOWN"]
        reached = sum(1 for c in built if c.get("reached"))
        per = [c["per_eval_ms"] for c in cands]
        picked = u["picked"]
        t = u["targets"]
        target = f"d{t.get('dock_pressure', '—')} c{t.get('critical', '—')}"
        end = u["fail_code"] or u["stop"]
        m = picked["measured"]["readings"] if picked and picked.get("measured") else None
        reads = "—" if m is None else f"{m['dock_pressure']} / {m['critical']} / {fmt(m['safe_share'], 3)} / {fmt(m['p_greedy'], 3)} / {m['blind_steps']}"
        cons = sum(c["retractions"]["CONSTRAINT"] for c in built)
        allr = sum(sum(c["retractions"].values()) for c in built)
        print(
            f"| {name} | {'是' if mode == 'admit' else '不经准入'} | {u['colors']} | {u['cars']} | {target} | "
            f"{'是' if picked and picked['hit'] else '否'} | {fmt(picked['loss'], 2) if picked else '—'} | {reads} | {end} | "
            f"{len(built)} / {len(unknown)} | {reached}/{len(built)} | {cons} / {allr} | {fmt(sum(c['build_ms'] for c in cands) / len(cands) / 1000, 2)} | "
            f"{fmt(q(per, .5))} / {fmt(q(per, .95))} | {fmt(u['total_ms'] / 1000, 1)} |"
        )
    print("\n| 尺寸 | 画作数 | 命中 | 快档到达（候选） | 每候选 s 均值 | 每次评估 p50 / p95 ms | 单关总耗时 s 均值 |")
    print("|---|---|---|---|---|---|---|")
    for size in SIZES:
        us = [u for u in rows if u.get("size") == size and u.get("candidates")]
        if not us:
            print(f"| {size} | 0 | | | | | |")
            continue
        cands = [c for u in us for c in u["candidates"]]
        built = [c for c in cands if c["status"] == "BUILT"]
        per = [c["per_eval_ms"] for c in cands]
        hits = sum(1 for u in us if u["picked"] and u["picked"]["hit"])
        print(
            f"| {size} | {len(us)} | {hits}/{len(us)} | {sum(1 for c in built if c.get('reached'))}/{len(cands)} | "
            f"{fmt(sum(c['build_ms'] for c in cands) / len(cands) / 1000, 2)} | {fmt(q(per, .5))} / {fmt(q(per, .95))} | "
            f"{fmt(sum(u['total_ms'] for u in us) / len(us) / 1000, 1)} |"
        )
