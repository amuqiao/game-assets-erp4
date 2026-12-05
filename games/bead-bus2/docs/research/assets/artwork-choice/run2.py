# -*- coding: utf-8 -*-
# 全部指标：竞品（原尺寸 + 缩到五个预设尺寸）与我们第 14/18 版
import json, os, sys, glob
import numpy as np
sys.path.insert(0, '.')
from metrics import image_metrics, rule_metrics, extra_metrics, load_png
from PIL import Image
T = sys.argv[1]
g = json.load(open('grids/grids.json'))
LV = json.load(open('levels.json'))
SEATS = {'17x18': 12, '24x28': 20, '30x32': 24, '38x42': 30, '38x52': 30}
def allm(a, rgb, S):
    m = image_metrics(a); m.update(rule_metrics(a, S=S, runs=4)); m.update(extra_metrics(a, rgb, S)); return m
def down(a, W, H):
    h0, w0 = a.shape; out = np.zeros((H, W), int)
    for y in range(H):
        for x in range(W):
            y0 = y*h0//H; x0 = x*w0//W
            out[y, x] = np.bincount(a[y0:max(y0+1, (y+1)*h0//H), x0:max(x0+1, (x+1)*w0//W)].ravel()).argmax()
    return out
out = []
for f, r in g.items():
    k = f[:8]
    if k not in LV: continue
    a = np.array(r['grid']); rgb = np.array(r['rgb'])
    if k in ('098204d0', '98ffe21f'): a = np.where(a == a[0, 0], -1, a)
    m = dict(src='竞品原尺寸', id=k, level=LV[k], size=f"{r['w']}x{r['h']}"); m.update(allm(a, rgb, 30)); out.append(m)
    if r['w'] >= 36 and r['h'] >= 50:
        for size, S in SEATS.items():
            W, H = map(int, size.split('x')); b = a if (W, H) == a.shape[::-1] else down(a, W, H)
            m = dict(src='竞品缩放', id=k, level=LV[k], size=size); m.update(allm(b, rgb, S)); out.append(m)
    print(k, flush=True)
for run, name in (('r1', '第14版'), ('r5', '第18版'), ('hold', '第18版验证')):
    for p in sorted(glob.glob(f'{T}/{run}/img/s*.png')):
        if p.endswith('-raw.png'): continue
        n = os.path.basename(p)[:-4]; size = n.split('-')[0][1:]
        a = load_png(p); im = np.asarray(Image.open(p).convert('RGBA'))
        keys = {}; 
        for y in range(a.shape[0]):
            for x in range(a.shape[1]):
                if a[y, x] >= 0: keys[a[y, x]] = im[y, x, :3]
        rgb = np.array([keys[i] for i in range(len(keys))])
        m = dict(src=name, id=n, size=size); m.update(allm(a, rgb, SEATS[size])); out.append(m)
json.dump(out, open('metrics2.json', 'w'), ensure_ascii=False, indent=0, default=float)
