# -*- coding: utf-8 -*-
# 画作结构指标：图像层（色块）+ 规则层（底边开放、按 A3 同色就近取珠的随机玩家模拟）
import json, sys, os, random
from collections import deque
import numpy as np
from PIL import Image

def components(g):
    H, W = g.shape; seen = np.zeros_like(g, bool); sizes = []
    for y in range(H):
        for x in range(W):
            if g[y, x] < 0 or seen[y, x]: continue
            c = g[y, x]; q = [(y, x)]; seen[y, x] = True; n = 0
            while q:
                a, b = q.pop(); n += 1
                for dy, dx in ((1,0),(-1,0),(0,1),(0,-1)):
                    u, v = a+dy, b+dx
                    if 0 <= u < H and 0 <= v < W and not seen[u, v] and g[u, v] == c:
                        seen[u, v] = True; q.append((u, v))
            sizes.append(n)
    return sizes

def image_metrics(g):
    H, W = g.shape; beads = int((g >= 0).sum())
    sizes = components(g)
    cnt = np.bincount(g[g >= 0])
    # 孤点：四邻都不同色（空格算不同）
    iso = 0; diff = 0; pairs = 0
    for y in range(H):
        for x in range(W):
            if g[y, x] < 0: continue
            same = 0
            for dy, dx in ((1,0),(-1,0),(0,1),(0,-1)):
                u, v = y+dy, x+dx
                if 0 <= u < H and 0 <= v < W and g[u, v] == g[y, x]: same += 1
            iso += same == 0
            for dy, dx in ((1,0),(0,1)):
                u, v = y+dy, x+dx
                if u < H and v < W and g[u, v] >= 0:
                    pairs += 1; diff += g[u, v] != g[y, x]
    # 每行颜色数（该行 ≥2 珠的颜色）与 5×5 窗口颜色数
    rowc = [sum(1 for c in np.unique(g[y][g[y] >= 0]) if (g[y] == c).sum() >= 2) for y in range(H)]
    win = []
    for y in range(0, H-4, 2):
        for x in range(0, W-4, 2):
            w = g[y:y+5, x:x+5]; w = w[w >= 0]
            if len(w) >= 13: win.append(len(np.unique(w)))
    # 颜色纵向分布：画面按高度分 6 段，每色出现（≥ 该色 3%）的段数 / 6，按珠数加权
    bands = np.array_split(np.arange(H), 6); spread = 0
    for c in range(len(cnt)):
        if cnt[c] == 0: continue
        k = sum(1 for b in bands if (g[b] == c).sum() >= max(2, 0.03*cnt[c]))
        spread += cnt[c] * k / 6
    return dict(beads=beads, colors=int((cnt > 0).sum()), mean_region=round(beads/len(sizes), 1),
                top_region=round(max(sizes)/beads, 3), noise=round(iso/beads, 3), edge=round(diff/max(pairs,1), 3),
                row_colors=round(float(np.mean(rowc)), 2), win_colors=round(float(np.mean(win)), 2) if win else None,
                depth_spread=round(spread/beads, 2))

def play(g, S, rng):
    """随机玩家：每步从露出颜色里随机挑一色发一辆 S 座车，按 A1/A3 取最近的 S 颗（只走空格，到底行即出）。
    记录每步露出的颜色数，以及「一色连吃」的比例。"""
    g = g.copy(); H, W = g.shape; left = np.bincount(g[g >= 0]).astype(int)
    choices = []; steps = 0
    while (g >= 0).any():
        # 露出：从底边外经空格可达的珠子（珠子本身可作终点）
        dist = np.full((H, W), -1); q = deque()
        for x in range(W):
            if g[H-1, x] < 0: dist[H-1, x] = 0; q.append((H-1, x))
        front = {}
        for x in range(W):
            if g[H-1, x] >= 0: front.setdefault(int(g[H-1, x]), []).append((0, H-1, x))
        while q:
            a, b = q.popleft()
            for dy, dx in ((1,0),(-1,0),(0,1),(0,-1)):
                u, v = a+dy, b+dx
                if 0 <= u < H and 0 <= v < W and dist[u, v] < 0:
                    dist[u, v] = dist[a, b] + 1
                    if g[u, v] < 0: q.append((u, v))
                    else: front.setdefault(int(g[u, v]), []).append((dist[u, v], u, v))
        cols = sorted(front); choices.append(len(cols))
        c = rng.choice(cols); take = min(S, left[c])
        # A3 近似：一次 BFS 穿过空格与本色格（本色珠取走后即空），按距离取最近的 take 颗
        dist = np.full((H, W), -1); q = deque(); got = 0
        for x in range(W):
            if g[H-1, x] < 0 or g[H-1, x] == c: dist[H-1, x] = 0; q.append((H-1, x))
        order = []
        while q:
            a, b = q.popleft()
            if g[a, b] == c: order.append((a, b))
            for dy, dx in ((1,0),(-1,0),(0,1),(0,-1)):
                u, v = a+dy, b+dx
                if 0 <= u < H and 0 <= v < W and dist[u, v] < 0 and (g[u, v] < 0 or g[u, v] == c):
                    dist[u, v] = dist[a, b] + 1; q.append((u, v))
        for (u, v) in order[:take]:
            g[u, v] = -1; left[c] -= 1
        steps += 1
        if steps > 5000: break
    return choices

def rule_metrics(g, S=30, runs=6):
    rng = random.Random(7); ch = []
    for _ in range(runs): ch += play(g, S, rng)
    ch = np.array(ch)
    return dict(choice_mean=round(float(ch.mean()), 2), choice_p10=int(np.percentile(ch, 10)), narrow=round(float((ch <= 2).mean()), 3))

def load_png(p):
    im = np.asarray(Image.open(p).convert('RGBA')); H, W, _ = im.shape
    g = np.full((H, W), -1); keys = {}
    for y in range(H):
        for x in range(W):
            if im[y, x, 3] < 128: continue
            k = tuple(im[y, x, :3]); g[y, x] = keys.setdefault(k, len(keys))
    return g

def extra_metrics(g, rgb=None, S=30):
    """补充指标：自剥遮挡、每色块数、小色、PNG 压缩比、色彩丰富度（Hasler–Süsstrunk M3）。"""
    import io
    H, W = g.shape; beads = int((g >= 0).sum()); cnt = np.bincount(g[g >= 0])
    occ_beads = 0; occ_colors = 0; occ_max = 0.0
    for c in range(len(cnt)):
        if cnt[c] == 0: continue
        seen = np.zeros((H, W), bool); q = deque()
        for x in range(W):
            if g[H-1, x] < 0 or g[H-1, x] == c: seen[H-1, x] = True; q.append((H-1, x))
        while q:
            a, b = q.popleft()
            for dy, dx in ((1,0),(-1,0),(0,1),(0,-1)):
                u, v = a+dy, b+dx
                if 0 <= u < H and 0 <= v < W and not seen[u, v] and (g[u, v] < 0 or g[u, v] == c):
                    seen[u, v] = True; q.append((u, v))
        hid = int(((g == c) & ~seen).sum()); occ_beads += hid
        if hid: occ_colors += 1
        occ_max = max(occ_max, hid / cnt[c])
    ncomp = len(components(g)); used = int((cnt > 0).sum())
    small = int(((cnt > 0) & (cnt < S)).sum())
    # PNG 压缩：每格字节数（同一调色板下，越碎越难压）
    pal = rgb if rgb is not None else np.random.RandomState(0).randint(0, 255, (len(cnt), 3))
    img = np.zeros((H, W, 3), np.uint8); img[g >= 0] = np.array(pal)[g[g >= 0]]
    buf = io.BytesIO(); Image.fromarray(img).save(buf, 'PNG', optimize=True)
    R, G, B = [img[..., i][g >= 0].astype(float) for i in range(3)]
    rg = R - G; yb = 0.5 * (R + G) - B
    m3 = np.sqrt(rg.std()**2 + yb.std()**2) + 0.3 * np.sqrt(rg.mean()**2 + yb.mean()**2)
    return dict(occluded_share=round(occ_beads / beads, 3), occluded_colors=occ_colors, max_occlusion=round(occ_max, 2),
                comps_per_color=round(ncomp / used, 1), small_colors=small,
                png_bpc=round(len(buf.getvalue()) / (H * W), 3), colorfulness=round(float(m3), 1))
