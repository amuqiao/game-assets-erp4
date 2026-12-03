# -*- coding: utf-8 -*-
# 用法：python3 rs15-montage.py <输出目录> model=清单 [model=清单 ...]
# 每个清单行「主题 策略 job_id …」；同一 (模型, 主题, 策略) 取最后一个成功的 Job。输出 montage.png 与 rs15-results.json。
import io, json, sys, urllib.request
from PIL import Image, ImageDraw, ImageFont
B = "http://127.0.0.1:5401/api/games/bead-bus2"
H = {"X-Client": "CLI"}
def get(p, raw=False):
    r = urllib.request.urlopen(urllib.request.Request(B + p, headers=H)).read()
    return r if raw else json.loads(r)
out = sys.argv[1]
THEMES = ["灯塔海岸", "火箭升空", "城市夜景", "海底珊瑚礁"]
STRATS = ["llm_expand", "llm_layered", "llm_layered_contrast", "llm_art_director"]
SHORT = {"llm_expand": "基线", "llm_layered": "正例", "llm_layered_contrast": "正反例", "llm_art_director": "美术指导"}
cells, rows = {}, []
for spec in sys.argv[2:]:
    model, path = spec.split("=")
    for line in open(path, encoding="utf-8"):
        title, st, jid = line.split()[:3]
        j = get("/jobs/" + jid)
        row = {"model": model, "theme": title, "strategy": st, "job": jid, "state": j["state"]}
        if j["state"] == "SUCCEEDED":
            iid = j["outputs"]["first"]["ref_id"]
            it = get("/items/" + iid)
            a = it["attributes"]
            row.update(item=iid, version=a.get("prompt_version"), colors=a.get("colors"), edge=a.get("edge_density"),
                       region=a.get("mean_region"), fidelity=a.get("fidelity"), cars=a.get("cars"))
            cells[(model, title, st)] = (Image.open(io.BytesIO(get("/items/%s/content" % iid, raw=True))).convert("RGBA"), row)
        else:
            row["failure"] = (j.get("failure") or {}).get("code")
        rows.append(row)
json.dump(rows, open(out + "/rs15-results.json", "w"), ensure_ascii=False, indent=1)
models = [s.split("=")[0] for s in sys.argv[2:]]
SCALE, PAD, LABEL = 6, 10, 46
W, Hh = 38 * SCALE, 52 * SCALE
font = ImageFont.truetype("/System/Library/Fonts/STHeiti Medium.ttc", 15)
cols = [(m, s) for m in models for s in STRATS]
img = Image.new("RGB", (90 + len(cols) * (W + PAD), 34 + len(THEMES) * (Hh + LABEL + PAD)), "white")
d = ImageDraw.Draw(img)
for c, (m, s) in enumerate(cols):
    d.text((90 + c * (W + PAD), 8), "%s · %s" % (m.replace("gpt-", ""), SHORT[s]), fill="black", font=font)
for r, t in enumerate(THEMES):
    y = 34 + r * (Hh + LABEL + PAD)
    d.text((6, y + Hh // 2), t, fill="black", font=font)
    for c, (m, s) in enumerate(cols):
        x = 90 + c * (W + PAD)
        cell = cells.get((m, t, s))
        if cell is None:
            d.rectangle([x, y, x + W, y + Hh], outline="gray")
            d.text((x + 8, y + Hh // 2), "未出图", fill="gray", font=font)
            continue
        pic, row = cell
        bg = Image.new("RGBA", pic.size, (255, 255, 255, 255)); bg.alpha_composite(pic)
        img.paste(bg.convert("RGB").resize((W, Hh), Image.NEAREST), (x, y))
        d.text((x, y + Hh + 4), "边界 %.2f 均块 %.1f" % (row["edge"], row["region"]), fill="black", font=font)
        d.text((x, y + Hh + 24), "%s 色 v%s 保真 %s" % (row["colors"], row["version"], row["fidelity"]), fill="black", font=font)
img.save(out + "/montage.png")
for m in models:
    for s in STRATS:
        es = [cells[(m, t, s)][1]["edge"] for t in THEMES if (m, t, s) in cells]
        rs = [cells[(m, t, s)][1]["region"] for t in THEMES if (m, t, s) in cells]
        print(m, s, len(es), "edge", es, "region", rs)
