# Draw base-level column layouts of three strategies for three representative artworks (seed 1, candidate 0).
import sys, site, json, os
sys.path.append(site.getusersitepackages())
from PIL import Image, ImageDraw, ImageFont
B = os.path.dirname(os.path.abspath(__file__))
pal = json.load(open(os.path.join(B, "palette.json")))
units = json.load(open(os.path.join(B, os.environ.get("RES", "results.json"))))["units"]
FONT = "/System/Library/Fonts/Hiragino Sans GB.ttc"
ft = ImageFont.truetype(FONT, 22); fs = ImageFont.truetype(FONT, 13); fm = ImageFont.truetype(FONT, 16)
PICK = sys.argv[1:] or ["s17x18_红苹果", "s30x32_海上帆船", "s38x52_灯塔海岸"]
LAY = [("peel_round_robin", "round_robin 轮流分列"), ("peel_cluster", "cluster 同色集中"), ("peel_seeded", "seeded 种子扰动")]
CW, CH, GAP, PADX = 46, 22, 8, 24
def lum(h):
    r, g, b = int(h[1:3], 16), int(h[3:5], 16), int(h[5:7], 16)
    return 0.299 * r + 0.587 * g + 0.114 * b
panels = []
for name in PICK:
    row = []
    for lay, lt in LAY:
        u = next(u for u in units if os.path.basename(u["png"])[:-4] == name and u["layout"] == lay and u["seed"] == "1")
        c = u["candidates"][0]
        row.append((lt, c, u))
    panels.append((name, row))
# size
def panel_h(row): return max(len(col) for _, c, _ in row for col in c["base_columns"]) * CH
W = PADX * 2 + 3 * (5 * (CW + GAP) + 60)
H = 60 + sum(110 + panel_h(r) for _, r in panels)
img = Image.new("RGB", (W, H), "white"); d = ImageDraw.Draw(img)
d.text((PADX, 16), "三种排布策略的基础关列布局（种子 1，候选 0；每列从上到下＝队首到队尾，块内数字＝座位数）", font=fm, fill="#222")
y = 60
for name, row in panels:
    u0 = row[0][2]; a = u0["admit"]
    d.text((PADX, y), f"{name.replace('_', ' ')}   N={a['n']}  车={a['cars']}  列={a['columns']}  Smax={a['seat_cap']}", font=ft, fill="#111")
    y += 40
    x0 = PADX
    for lt, c, u in row:
        s = c["base_struct"]
        d.text((x0, y), lt, font=fm, fill="#333")
        d.text((x0, y + 22), f"每列色数 {s['colors_per_col_mean']:.1f}  同色跨列 {s['span_mean_multi'] or 0:.1f}  基础损失 {c['base_loss']:.2f}", font=fs, fill="#666")
        top = y + 50
        for ci, col in enumerate(c["base_columns"]):
            cx = x0 + ci * (CW + GAP)
            d.text((cx + CW // 2 - 4, top), str(ci + 1), font=fs, fill="#999")
            for ri, (k, seats) in enumerate(col):
                h = pal["hex"][k]; ry = top + 18 + ri * CH
                d.rectangle([cx, ry, cx + CW, ry + CH - 2], fill=h, outline="#888")
                d.text((cx + 4, ry + 3), f"{pal['name'][k]}{seats}", font=fs, fill="#000" if lum(h) > 140 else "#fff")
        x0 += 5 * (CW + GAP) + 60
    y += 70 + panel_h(row)
img = img.crop((0, 0, W, y))
img.save(os.path.join(B, "layouts.png")); print(img.size)
