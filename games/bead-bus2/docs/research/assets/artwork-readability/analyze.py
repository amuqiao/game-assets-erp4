# -*- coding: utf-8 -*-
import json, statistics as st, sys
rows = json.load(open("clip.json", encoding="utf-8"))
ORDER = ["original", "g12x13", "g17x18", "s24x28", "s30x32", "s38x42", "s38x52"]
def by(g, made=None):
    return [r for r in rows if r["grid"] == g and (made is None or r["made"] != "s17x18")]
print("== 按网格（只看铺满场景原图，n 张）：top1 / top3 / 真题材概率中位 / 语义保真中位 / 保真分中位")
for g in ORDER:
    rs = by(g, "scene")
    for k in ["photo", "pixel"]:
        t1 = sum(r[k]["rank"] == 1 for r in rs) / len(rs); t3 = sum(r[k]["rank"] <= 3 for r in rs) / len(rs)
        pm = st.median(r[k]["p"] for r in rs)
        sem = st.median(r["semantic"] for r in rs) if g != "original" else 1
        fid = st.median(r["fidelity"] for r in rs) if g != "original" else 1
        print(f"{g:9s} {k:5s} n={len(rs):3d} top1={t1:.2f} top3={t3:.2f} p={pm:.2f} sem={sem:.3f} fid={fid:.3f}")
# 每个题材：原图认得出（photo top1）的前提下，最小能认出的网格
print("== 每个题材（原图 top1 的样本）：各网格 top1 比例")
themes = sorted(set(r["theme"] for r in rows))
res = {}
for t in themes:
    ids = [r["id"] for r in rows if r["theme"] == t and r["grid"] == "original" and r["photo"]["rank"] == 1 and r["made"] != "s17x18"]
    if not ids: 
        o = [r for r in rows if r["theme"] == t and r["grid"] == "original" and r["made"] != "s17x18"]
        print(f"{t}: 原图都没认对（{[r['photo']['top'] for r in o]}）"); continue
    line = []
    for g in ORDER[1:]:
        rs = [r for r in rows if r["id"] in ids and r["grid"] == g]
        line.append(f"{g[1:]}:{sum(r['photo']['rank']==1 for r in rs)}/{len(rs)}")
    print(t, " ".join(line))
# 代码指标与可认度：相关（Spearman）
def rank(xs):
    o = sorted(range(len(xs)), key=lambda i: xs[i]); r = [0]*len(xs)
    for k, i in enumerate(o): r[i] = k
    return r
def spearman(a, b):
    ra, rb = rank(a), rank(b); n = len(a); ma, mb = sum(ra)/n, sum(rb)/n
    cov = sum((x-ma)*(y-mb) for x, y in zip(ra, rb)); va = sum((x-ma)**2 for x in ra); vb = sum((y-mb)**2 for y in rb)
    return cov / (va*vb)**0.5
gs = [r for r in rows if r["grid"] != "original" and r["made"] != "s17x18"]
y = [r["photo"]["p"] for r in gs]
print("== Spearman 与真题材概率（全部网格）")
for k in ["fidelity", "edge", "region", "colors", "semantic"]:
    print(k, round(spearman([r[k] for r in gs], y), 3))
print("cells", round(spearman([r["w"]*r["h"] for r in gs], y), 3))
for g in ["s24x28", "s38x52"]:
    gg = [r for r in gs if r["grid"] == g]; yy = [r["photo"]["p"] for r in gg]
    print(g, {k: round(spearman([r[k] for r in gg], yy), 3) for k in ["fidelity", "edge", "region", "semantic"]})
