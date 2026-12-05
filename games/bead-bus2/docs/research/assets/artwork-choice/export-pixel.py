# -*- coding: utf-8 -*-
# 把抽出的竞品格网导出成标准像素画（一格一像素）：
#   <out>/<关号>-<名>.png          原色（聚类均值），空格透明
#   <out>/palette/<关号>-<名>.png  映射到游戏 25 色调色板（≤ 16 色，超出把最少的颜色并入最近色），可直接当画作喂出关
#   <out>/preview/<关号>-<名>.png  8 倍放大预览
#   <out>/index.json               清单：关号、名称、尺寸、颜色数、来源截图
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
SKIPPED = {'9f1bdbbf': '与第 350 关重复', 'e0d1e481': '与第 1 关重复', 'fd1dcc95': '与第 3 关重复', 'e0fcff0e': '第 356 关，画面被分享浮层遮挡'}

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
                      empty_cells=int(empty.sum()), screenshot=f))
index.sort(key=lambda e: e['level'])
json.dump(dict(items=index, skipped=SKIPPED), open(os.path.join(out, 'index.json'), 'w'), ensure_ascii=False, indent=1)
for e in index: print(e['file'], f"{e['width']}x{e['height']}", e['colors'], e['palette_colors'])
