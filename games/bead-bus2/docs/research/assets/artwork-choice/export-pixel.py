# -*- coding: utf-8 -*-
# 把抽出的竞品格网导出成标准像素画（一格一像素）：
#   <out>/<关号>-<名>.png          原色（聚类均值），空格透明
#   <out>/palette/<关号>-<名>.png  映射到游戏 25 色调色板（≤ 16 色，超出把最少的颜色并入最近色），可直接当画作喂出关
#   <out>/preview/<关号>-<名>.png  8 倍放大预览
#   <out>/index.json               清单：关号、名称、尺寸、颜色数、来源截图
#   规范化：先补齐被界面遮住的格（小程序胶囊按钮、关卡标签、免广告角标、分享浮层：落在这些屏幕区域里的格，
#   用周围未遮挡格的众数逐圈填），再按就近的预设尺寸补边（铺满的画复制边缘行列，透明留空的补空格），全部落到
#   17×18 / 24×28 / 30×32 / 38×42 / 38×52。
# 用法：python3 export-pixel.py <grids.json> <palette.ts> <out>
import json, os, re, sys
import numpy as np
from PIL import Image

NAMES = {
    '98ffe21f': (1, 'ladybug'), '098204d0': (2, 'strawberry'), 'dc3000f5': (3, 'cow'), 'ce22a930': (4, 'elephant'),
    '7c28be4f': (5, 'capybara-skateboard'), '8e7aaecb': (6, 'tiger-santa'), 'bb8ee94c': (7, 'cat-sunglasses'),
    '1862770d': (8, 'bee-cucumber'), 'a8ba095e': (9, 'dog-toast'), 'cddae08f': (10, 'planet'), '1095a84e': (11, 'angel'),
    '2ef127f4': (12, 'burger'), 'f55e7751': (19, 'rabbit-carrot'), '94a61e8b': (20, 'bear-saxophone'),
    'c4fa3b9f': (328, 'panda'), '970f3a68': (331, 'duck-pattern'), 'ae337851': (348, 'farmer-cat'),
    '7ca07de5': (350, 'fox-noodles'), 'b4f29172': (351, 'hooded-raccoon'), 'd23a004b': (352, 'squirrel'),
    'e974becd': (353, 'puppy-skating'), '5db09be7': (354, 'watermelon-bowl'), 'b296c2ee': (355, 'cat-bowl'),
    '822424bb': (357, 'superhero-fox'),
}
# 背景是空格（棋盘灰）的入门关：角上那种颜色当空格
EMPTY_CORNER = {'98ffe21f', '098204d0'}
NAMES['e0fcff0e'] = (356, 'steam-train')
UNRELIABLE = {'e0fcff0e': '分享浮层遮住左下约 240 格，按周围众数补齐，形状不可信，只作参考'}
SKIPPED = {'9f1bdbbf': '与第 350 关重复', 'e0d1e481': '与第 1 关重复', 'fd1dcc95': '与第 3 关重复'}
PRESETS = [(17, 18), (24, 28), (30, 32), (38, 42), (38, 52)]
# 屏幕坐标（1170 宽截图）里的遮挡区：(x0, y0, x1, y1, 只在格与珠子模板相关低于此值时算遮挡；1 = 一律算)
ZONES = [(790, 150, 1160, 255, 1.0),    # 小程序胶囊按钮（半透明）
         (40, 110, 400, 215, 1.0),      # 设置齿轮与关卡标签
         (990, 395, 1170, 560, 0.5)]    # 免广告角标（只有部分截图有）
EXTRA_ZONES = {'e0fcff0e': [(0, 740, 360, 1240, 1.0)]}   # 第 356 关的分享浮层

def occluded(k, r):
    h, w = r['h'], r['w']; x0, y0, x1, y1 = r['bbox']; corr = np.array(r['corr'])
    m = np.zeros((h, w), bool)
    for y in range(h):
        for x in range(w):
            cx = x0 + (x + 0.5) * (x1 - x0) / w; cy = y0 + (y + 0.5) * (y1 - y0) / h
            for zx0, zy0, zx1, zy1, lim in ZONES + EXTRA_ZONES.get(k, []):
                if zx0 <= cx <= zx1 and zy0 <= cy <= zy1 and corr[y, x] < lim: m[y, x] = True
    return m

def fill(g, m):
    g = g.copy(); m = m.copy(); H, W = g.shape
    while m.any():
        nxt = m.copy()
        for y, x in zip(*np.where(m)):
            nb = [g[v, u] for v in range(max(0, y-1), min(H, y+2)) for u in range(max(0, x-1), min(W, x+2)) if not m[v, u]]
            if nb: g[y, x] = np.bincount(nb).argmax(); nxt[y, x] = False
        if (nxt == m).all(): break
        m = nxt
    return g

def to_preset(g, empty):
    h, w = g.shape
    W, H = min(PRESETS, key=lambda p: abs(p[0] - w) + abs(p[1] - h))
    assert W >= w and H >= h, (w, h, W, H)
    l = (W - w) // 2; t = (H - h) // 2
    if empty.any():   # 透明留空：补空格
        G = np.full((H, W), g[empty][0]); E = np.ones((H, W), bool)
        G[t:t+h, l:l+w] = g; E[t:t+h, l:l+w] = empty
        return G, E
    # 铺满：每条新边用相邻那条边的众数色补（不拉伸边缘细节）
    G = np.zeros((H, W), g.dtype); G[t:t+h, l:l+w] = g
    mode = lambda a: np.bincount(np.asarray(a).ravel()).argmax()
    G[:t, :] = mode(g[0]); G[t+h:, :] = mode(g[-1])
    G[t:t+h, :l] = mode(g[:, 0]); G[t:t+h, l+w:] = mode(g[:, -1])
    return G, np.zeros((H, W), bool)

def lab(rgb):
    c = np.asarray(rgb, float) / 255.0
    c = np.where(c > 0.04045, ((c + 0.055) / 1.055) ** 2.4, c / 12.92)
    M = np.array([[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]])
    xyz = c @ M.T / np.array([0.9505, 1.0, 1.089])
    f = np.where(xyz > 0.008856, np.cbrt(xyz), 7.787 * xyz + 16 / 116)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], -1)

grids = json.load(open(sys.argv[1]))
pal = [tuple(int(h[i:i + 2], 16) for i in (1, 3, 5)) for h in re.findall(r'"(#[0-9a-f]{6})"', open(sys.argv[2]).read())]
PL = lab(np.array(pal)); out = sys.argv[3]
for d in ('', 'palette', 'preview'): os.makedirs(os.path.join(out, d), exist_ok=True)
index = []
for f, r in sorted(grids.items()):
    k = f[:8]
    if k not in NAMES: continue
    level, name = NAMES[k]; fn = f'L{level:03d}-{name}.png'
    g = np.array(r['grid']); rgb = np.array(r['rgb'])
    empty = np.zeros(g.shape, bool)
    if k in EMPTY_CORNER: empty = g == g[0, 0]
    occ = occluded(k, r) & ~empty
    g = fill(g, occ)
    raw_size = f"{g.shape[1]}x{g.shape[0]}"
    g, empty = to_preset(g, empty)
    img = np.zeros(g.shape + (4,), np.uint8); img[..., :3] = rgb[g]; img[..., 3] = np.where(empty, 0, 255)
    Image.fromarray(img).save(os.path.join(out, fn))
    Image.fromarray(img).resize((g.shape[1] * 8, g.shape[0] * 8), Image.NEAREST).save(os.path.join(out, 'preview', fn))
    # 调色板版
    idx = np.array([int(np.argmin(((PL - lab(np.array(c))) ** 2).sum(1))) for c in rgb])
    p = idx[g]
    while True:
        u, n = np.unique(p[~empty], return_counts=True)
        if len(u) <= 16: break
        c = u[np.argmin(n)]; rest = [x for x in u if x != c]
        p[p == c] = rest[int(np.argmin(((PL[rest] - PL[c]) ** 2).sum(1)))]
    pimg = np.zeros(g.shape + (4,), np.uint8); pimg[..., :3] = np.array(pal, np.uint8)[p]; pimg[..., 3] = np.where(empty, 0, 255)
    Image.fromarray(pimg).save(os.path.join(out, 'palette', fn))
    index.append(dict(level=level, name=name, file=fn, width=int(g.shape[1]), height=int(g.shape[0]),
                      colors=int(len(np.unique(g[~empty]))), palette_colors=int(len(np.unique(p[~empty]))),
                      empty_cells=int(empty.sum()), filled_cells=int(occ.sum()), note=UNRELIABLE.get(k), extracted_size=raw_size, screenshot=f))
index.sort(key=lambda e: e['level'])
json.dump(dict(items=index, skipped=SKIPPED), open(os.path.join(out, 'index.json'), 'w'), ensure_ascii=False, indent=1)
for e in index: print(e['file'], e['extracted_size'], '->', f"{e['width']}x{e['height']}", 'filled', e['filled_cells'], 'colors', e['colors'], e['palette_colors'])
