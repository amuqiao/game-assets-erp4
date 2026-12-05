# -*- coding: utf-8 -*-
# 从竞品截图抽珠子格网：估格距 → 相位 → 按纹理能量找画板 → 逐格取中心色 → Lab 聚类
import sys, os, json
import numpy as np
from PIL import Image

def subpeak(ac, lo, hi):
    i = int(np.argmax(ac[lo:hi])) + lo
    a, b, c = ac[i-1], ac[i], ac[i+1]
    d = (a - c) / (2 * (a - 2*b + c)) if (a - 2*b + c) != 0 else 0
    return i + d

def period(p, lo=15, hi=70):
    p = p - p.mean(); ac = np.correlate(p, p, 'full')[len(p)-1:]
    return subpeak(ac, lo, hi)

def phase(p, per):
    best = None
    for ph in np.arange(0, per, 0.5):
        idx = (ph + np.arange(0, len(p)/per) * per).astype(int)
        idx = idx[idx < len(p)]
        s = p[idx].mean()
        if best is None or s > best[0]: best = (s, ph)
    return best[1]

def runs(mask):
    best=(0,0,-1); i=0
    while i < len(mask):
        if mask[i]:
            j=i
            while j < len(mask) and mask[j]: j+=1
            if j-i > best[0]: best=(j-i,i,j)
            i=j
        else: i+=1
    return best[1], best[2]

def srgb2lab(c):
    c = np.clip(c,0,255)/255.0
    c = np.where(c > 0.04045, ((c+0.055)/1.055)**2.4, c/12.92)
    M = np.array([[0.4124,0.3576,0.1805],[0.2126,0.7152,0.0722],[0.0193,0.1192,0.9505]])
    xyz = c @ M.T / np.array([0.9505,1.0,1.089])
    f = np.where(xyz > 0.008856, np.cbrt(xyz), 7.787*xyz + 16/116)
    return np.stack([116*f[...,1]-16, 500*(f[...,0]-f[...,1]), 200*(f[...,1]-f[...,2])], -1)

OVR = {'98ffe21f': dict(bbox=(115, 346, 17, 18)), '8e7aaecb': dict(px=24.7, py=20.8, bbox=(114, 345, 38, 42)), 'f55e7751': dict(strict=True)}

def extract(path, ymax=None):
    o = OVR.get(os.path.basename(path)[:8], {})
    im = np.asarray(Image.open(path).convert('RGB'), dtype=float)
    H, W, _ = im.shape
    lim = ymax or min(H, 1560)
    g = im.mean(2)
    gx = np.abs(np.diff(g, axis=1))[:lim]
    gy = np.abs(np.diff(g, axis=0))[:lim]
    band = slice(int(lim*0.2), int(lim*0.8))
    cp = gx[band].mean(0); rp = gy[:, 250:W-250].mean(1)
    px = period(cp); py = period(rp[band])
    # 珠子格的横纵格距比约 1.19（俯视透视）；偏离两倍即取半
    px = o.get('px', px); py = o.get('py', py)
    if px / py > 1.8: px = px / 2
    elif py / px > 1.2: py = py / 2
    fx = phase(cp, px); fy = phase(rp, py)
    nx = int((W - fx) / px); ny = int((lim - fy) / py)
    # 每格的格内梯度剖面与模板的相关：珠子格有固定的缝与高光位置，界面元素没有
    k = 12
    def prof(r, c):
        y0 = int(fy + r*py); y1 = int(fy + (r+1)*py); x0 = int(fx + c*px); x1 = int(fx + (c+1)*px)
        a = gx[y0:y1, x0:x1].mean(0); b = gy[y0:y1, x0:x1].mean(1)
        a = np.interp(np.linspace(0, len(a)-1, k), np.arange(len(a)), a)
        b = np.interp(np.linspace(0, len(b)-1, k), np.arange(len(b)), b)
        return np.concatenate([a, b])
    P = np.array([[prof(r, c) for c in range(nx)] for r in range(ny)])
    mid = P[int(ny*0.35):int(ny*0.55), int(nx*0.3):int(nx*0.7)].reshape(-1, 2*k)
    T = np.median(mid, 0); T = T - T.mean()
    Pc = P - P.mean(2, keepdims=True)
    C = (Pc * T).sum(2) / (np.linalg.norm(Pc, axis=2) * np.linalg.norm(T) + 1e-9)
    bead = C > 0.6
    def span(m):
        idx = np.where(m)[0]
        # 以最长连续段为核，向两侧吸收间隔 ≤ 3 的段
        a, b = runs(m)
        if o.get('strict'): return a, b
        for i in idx[::-1]:
            if i < a and a - i <= 4: a = i
        for i in idx:
            if i >= b and i - b <= 3: b = i + 1
        return a, b
    r0, r1 = span(bead.mean(1) > 0.25); c0, c1 = span(bead.mean(0) > 0.25)
    if 'bbox' in o:
        bx, by, bw, bh = o['bbox']; fx, fy = bx, by; c0, r0, c1, r1 = 0, 0, bw, bh
    cells = np.zeros((r1-r0, c1-c0, 3))
    for r in range(r0, r1):
        for c in range(c0, c1):
            x0 = fx + c*px; y0 = fy + r*py
            # 珠子顶面：格内偏上中部
            xs = slice(int(x0+px*0.3), int(x0+px*0.7)); ys = slice(int(y0+py*0.2), int(y0+py*0.6))
            cells[r-r0, c-c0] = np.median(im[ys, xs].reshape(-1, 3), 0)
    # 每格与珠子模板的相关（界面图标、浮层遮住的格相关低），供导出时补齐
    Cb = np.array([[ (lambda P_: float((P_-P_.mean())@T/(np.linalg.norm(P_-P_.mean())*np.linalg.norm(T)+1e-9)))(prof(r, c)) if 0 <= r < ny and 0 <= c < nx else 1.0
                    for c in range(c0, c1)] for r in range(r0, r1)])
    return dict(px=px, py=py, cells=cells, bbox=(fx+c0*px, fy+r0*py, fx+c1*px, fy+r1*py), corr=Cb)

def cluster(cells, tol=14.0):
    lab = srgb2lab(cells.reshape(-1, 3))
    cents = []; members = []
    order = np.argsort(-np.linalg.norm(lab[:, 1:], axis=1))
    lab_sorted = lab
    assign = np.full(len(lab), -1)
    for it in range(3):
        if it == 0:
            for i in range(len(lab)):
                d = [np.linalg.norm(lab[i]-c) for c in cents]
                if d and min(d) < tol: assign[i] = int(np.argmin(d))
                else: cents.append(lab[i].copy()); assign[i] = len(cents)-1
        else:
            C = np.array(cents)
            dd = np.linalg.norm(lab[:, None, :] - C[None], axis=2); assign = dd.argmin(1)
        cents = [lab[assign == k].mean(0) if (assign == k).any() else cents[k] for k in range(len(cents))]
    # 合并：质心 ΔE < 10 的簇；≤ 3 格的小簇并入 ΔE < 25 的最近簇（阴影误差）
    while True:
        C = np.array(cents); n = np.bincount(assign, minlength=len(C))
        live = [k for k in range(len(C)) if n[k] > 0]; best = None
        for i in live:
            for j in live:
                if i >= j: continue
                d = np.linalg.norm(C[i]-C[j]); small = min(n[i], n[j]) <= 3
                if d < 10 or (small and d < 25):
                    if best is None or d < best[0]: best = (d, i, j)
        if best is None: break
        _, i, j = best; keep, drop = (i, j) if n[i] >= n[j] else (j, i)
        assign[assign == drop] = keep; cents[keep] = lab[assign == keep].mean(0)
    # 合并很小的簇（< 0.3% 且离别的簇 < 1.6 tol）
    labels = assign.reshape(cells.shape[:2])
    rgb = np.array([cells.reshape(-1,3)[assign == k].mean(0) if (assign==k).any() else [0,0,0] for k in range(len(cents))])
    return labels, rgb

if __name__ == '__main__':
    out = sys.argv[2]; os.makedirs(out, exist_ok=True)
    res = {}
    for f in sorted(x for x in os.listdir(sys.argv[1]) if x.lower().endswith(('.png', '.jpg', '.jpeg'))):
        r = extract(os.path.join(sys.argv[1], f))
        labels, rgb = cluster(r['cells'])
        # 重编号去掉空簇
        used = sorted(set(labels.ravel().tolist())); remap = {k:i for i,k in enumerate(used)}
        labels = np.vectorize(remap.get)(labels); rgb = rgb[used]
        h, w = labels.shape
        Image.fromarray(rgb[labels].astype('uint8')).resize((w*8, h*8), Image.NEAREST).save(os.path.join(out, f.split('.')[0][:8] + '.png'))
        res[f] = dict(w=w, h=h, px=round(r['px'],2), py=round(r['py'],2), bbox=[round(v) for v in r['bbox']], colors=len(used), grid=labels.tolist(), rgb=rgb.round().astype(int).tolist(), corr=np.round(r['corr'], 2).tolist())
        print(f[:8], w, h, round(r['px'],1), round(r['py'],1), [round(v) for v in r['bbox']], len(used))
    json.dump(res, open(os.path.join(out, 'grids.json'), 'w'))
