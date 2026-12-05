# -*- coding: utf-8 -*-
# 竞品 38×52 格网按众数缩到小尺寸，看同一张画在各尺寸上的读数
import json, numpy as np, sys
sys.path.insert(0, '.')
from metrics import image_metrics, rule_metrics
g = json.load(open('grids/grids.json'))
LATE = [k for k, r in g.items() if r['w'] >= 36 and r['h'] >= 50 and k[:8] not in ('e0fcff0e', '9f1bdbbf')]
def down(a, W, H):
    h0, w0 = a.shape; out = np.zeros((H, W), int)
    for y in range(H):
        for x in range(W):
            blk = a[y*h0//H:(y+1)*h0//H, x*w0//W:(x+1)*w0//W].ravel()
            out[y, x] = np.bincount(blk).argmax()
    # 重新编号
    u = {c: i for i, c in enumerate(np.unique(out))}; return np.vectorize(u.get)(out)
K = ['colors', 'mean_region', 'top_region', 'noise', 'row_colors', 'choice_mean', 'narrow']
for (W, H, S) in [(38, 52, 30), (30, 32, 24), (24, 28, 20), (17, 18, 12)]:
    rows = []
    for k in LATE:
        a = np.array(g[k]['grid']); b = a if (W, H) == (38, 52) else down(a, W, H)
        m = image_metrics(b); m.update(rule_metrics(b, S=S, runs=4)); rows.append(m)
    print(f'{W}x{H} n={len(rows)} ' + ' '.join(f'{k}={np.median([r[k] for r in rows]):.3g}' for k in K))
