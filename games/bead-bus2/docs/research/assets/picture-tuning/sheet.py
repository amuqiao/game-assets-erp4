# -*- coding: utf-8 -*-
"""出画调优对照图（RS-20）：每张画一格——左边原图、右边按格放大的原件（最近邻），下面是读数。
另算两项只看格子的读数写进 metrics.json：
- noise：孤点率，非空格里四邻都不同色（或空）的格子占比，越低越干净；
- top_region：最大同色连通块占非空格的比例（铺满时过大即「大片单调」）。
用法：python3 sheet.py <轮次目录>（读 <目录>/results.json 与 img/，写 sheet.jpg 与 metrics.json）。
"""
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(sys.argv[1])
results = json.loads((ROOT / "results.json").read_text(encoding="utf-8"))["results"]
TILE_H = 300
FONT = ImageFont.truetype("/System/Library/Fonts/STHeiti Medium.ttc", 15)


def grid_metrics(img):
    img = img.convert("RGBA")
    w, h = img.size
    px = img.load()
    cells = {(x, y): px[x, y] for x in range(w) for y in range(h) if px[x, y][3] > 0}
    if not cells:
        return {"noise": None, "top_region": None}
    lonely = 0
    for (x, y), c in cells.items():
        if all(cells.get((x + dx, y + dy)) != c for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))):
            lonely += 1
    seen, best = set(), 0
    for start, c in cells.items():
        if start in seen:
            continue
        stack, size = [start], 0
        seen.add(start)
        while stack:
            x, y = stack.pop()
            size += 1
            for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                n = (x + dx, y + dy)
                if n not in seen and cells.get(n) == c:
                    seen.add(n)
                    stack.append(n)
        best = max(best, size)
    return {"noise": round(lonely / len(cells), 3), "top_region": round(best / len(cells), 3)}


tiles, metrics = [], []
for r in results:
    a = r.get("attributes") or {}
    tag = f'{r["size"][1:]} s{r["seed"]}{"t" if r.get("transparent") else ""}'
    raw_path = ROOT / (r.get("raw") or "")
    grid_path = ROOT / (r.get("png") or "")
    m = {"size": r["size"], "seed": r["seed"], "state": r["state"], "title": a.get("title")}
    if grid_path.is_file():
        m.update(grid_metrics(Image.open(grid_path)))
    m.update({k: a.get(k) for k in ("colors", "fidelity", "mean_region", "edge_density", "readable")})
    m["P"] = int(r["prompt_summary"].split("，")[1].rstrip("色")) if r.get("prompt_summary") else None
    metrics.append(m)
    tile = Image.new("RGB", (2 * TILE_H + 10, TILE_H + 70), "white")
    if raw_path.is_file():
        raw = Image.open(raw_path).convert("RGBA")
        raw.thumbnail((TILE_H, TILE_H))
        bg = Image.new("RGBA", raw.size, (200, 200, 200, 255))
        tile.paste(Image.alpha_composite(bg, raw).convert("RGB"), (0, 0))
    if grid_path.is_file():
        g = Image.open(grid_path).convert("RGBA")
        k = max(1, min(TILE_H // g.height, TILE_H // g.width))
        g = g.resize((g.width * k, g.height * k), Image.NEAREST)
        bg = Image.new("RGBA", g.size, (200, 200, 200, 255))
        tile.paste(Image.alpha_composite(bg, g).convert("RGB"), (TILE_H + 10, 0))
    d = ImageDraw.Draw(tile)
    line1 = f'{tag} {a.get("title") or r.get("failure", {}).get("code", r["state"])}'
    line2 = (
        f'P{m["P"]}→{a.get("colors")}色 fid {a.get("fidelity")} 块 {a.get("mean_region")} '
        f'孤点 {m.get("noise")} 最大块 {m.get("top_region")} {a.get("readable") or ""}'
    )
    d.text((4, TILE_H + 6), line1, fill="black", font=FONT)
    d.text((4, TILE_H + 30), line2, fill="black", font=FONT)
    tiles.append(tile)

cols = 4
rows = (len(tiles) + cols - 1) // cols
tw, th = tiles[0].size
sheet = Image.new("RGB", (cols * (tw + 8), rows * (th + 8)), (235, 235, 235))
for i, t in enumerate(tiles):
    sheet.paste(t, ((i % cols) * (tw + 8), (i // cols) * (th + 8)))
sheet.save(ROOT / "sheet.jpg", quality=82)
(ROOT / "metrics.json").write_text(json.dumps(metrics, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(f"{len(tiles)} tiles → {ROOT / 'sheet.jpg'}")
