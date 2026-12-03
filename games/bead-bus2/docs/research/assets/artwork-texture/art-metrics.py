# -*- coding: utf-8 -*-
# 画作「大片同色 vs 层叠点缀」指标：从开发库取全部画作原件（一像素一珠），算连通块统计，并与已有特征对照。
import io
import json
import sys
import urllib.request
from collections import Counter

from PIL import Image

API = "http://127.0.0.1:5401/api/games/bead-bus2"
H = {"X-Client": "CLI"}


def req(path, body=None):
    data = None if body is None else json.dumps(body).encode()
    headers = dict(H)
    if body is not None:
        headers["Content-Type"] = "application/json"
    r = urllib.request.Request(API + path, data=data, headers=headers, method="POST" if body else "GET")
    return urllib.request.urlopen(r).read()


items = json.loads(req("/items:search", {"product_id": "artwork", "page_size": 50}))["items"]
rows = []
for it in items:
    img = Image.open(io.BytesIO(req("/items/%s/content" % it["id"]))).convert("RGBA")
    w, h = img.size
    px = img.load()
    grid = [[None if px[x, y][3] < 128 else px[x, y][:3] for x in range(w)] for y in range(h)]
    seen = [[False] * w for _ in range(h)]
    comps = []  # (color, size)
    for y in range(h):
        for x in range(w):
            c = grid[y][x]
            if c is None or seen[y][x]:
                continue
            stack = [(x, y)]
            seen[y][x] = True
            n = 0
            while stack:
                cx, cy = stack.pop()
                n += 1
                for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
                    if 0 <= nx < w and 0 <= ny < h and not seen[ny][nx] and grid[ny][nx] == c:
                        seen[ny][nx] = True
                        stack.append((nx, ny))
            comps.append((c, n))
    beads = sum(n for _, n in comps)
    colors = len({c for c, _ in comps})
    # 相邻两珠颜色不同的比例（边界密度）
    pairs = diff = 0
    for y in range(h):
        for x in range(w):
            c = grid[y][x]
            if c is None:
                continue
            for nx, ny in ((x + 1, y), (x, y + 1)):
                if nx < w and ny < h and grid[ny][nx] is not None:
                    pairs += 1
                    diff += grid[ny][nx] != c
    biggest = max(n for _, n in comps)
    per_color = Counter(c for c, _ in comps)
    small = sum(1 for _, n in comps if n <= 3)
    a = it["attributes"]
    rows.append(
        {
            "title": it["title"],
            "size": "%dx%d" % (w, h),
            "colors": colors,
            "beads": beads,
            "largest_region": round(biggest / beads, 3),
            "mean_region": round(beads / len(comps), 1),
            "regions_per_color": round(len(comps) / colors, 1),
            "small_regions": small,
            "edge_density": round(diff / pairs, 3),
            "layers": a.get("layers"),
            "max_occlusion": a.get("max_occlusion"),
            "occluded_colors": a.get("occluded_colors"),
            "ceiling_dock": a.get("ceiling_dock"),
            "accent_colors": a.get("accent_colors"),
            "strategy": a.get("prompt_strategy"),
        }
    )
rows.sort(key=lambda r: (r["size"], r["edge_density"]))
json.dump(rows, open(sys.argv[1], "w"), ensure_ascii=False, indent=1)
keys = ["title", "size", "colors", "largest_region", "mean_region", "regions_per_color", "small_regions", "edge_density", "layers", "max_occlusion", "occluded_colors", "ceiling_dock", "strategy"]
print("\t".join(keys))
for r in rows:
    print("\t".join(str(r[k]) for k in keys))
