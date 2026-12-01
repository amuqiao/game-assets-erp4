"""Contact sheet: one row per preset, thumbnails of each theme's chosen round.

Usage: python3 -I sheet.py <outdir> <dest.png> [round|final]
  round = an integer -> use that round for every theme (falls back to the latest available);
  final (default) -> latest round per theme.
"""
import glob, json, os, re, site, sys
sys.path.append(site.getusersitepackages())
from PIL import Image, ImageDraw, ImageFont  # noqa: E402

ORDER = ["17x18", "24x28", "30x32", "38x42", "38x52"]
Z = 8


def main():
    out, dest = sys.argv[1], sys.argv[2]
    want = sys.argv[3] if len(sys.argv) > 3 else "final"
    runs = {}
    for p in glob.glob(os.path.join(out, "*_r*.json")):
        r = json.load(open(p))
        runs.setdefault(r["theme"], {})[r["round"]] = r
    rows = {k: [] for k in ORDER}
    for theme, rs in sorted(runs.items()):
        k = max(rs) if want == "final" else max(x for x in rs if x <= int(want))
        r = rs[k]
        rows[r["metrics"]["size"]].append(r)
    font = ImageFont.load_default()
    cw, ch, pad, lab = 38 * Z, 52 * Z, 16, 30
    W = pad + 4 * (cw + pad) + 70
    H = pad + len(ORDER) * (ch + lab + pad)
    sheet = Image.new("RGB", (W, H), (255, 255, 255))
    d = ImageDraw.Draw(sheet)
    y = pad
    for size in ORDER:
        d.text((pad, y + 4), size, fill=(0, 0, 0), font=font)
        x = pad + 70
        for r in rows[size]:
            stem = f"{r['theme']}_r{r['round']}"
            im = Image.open(os.path.join(out, stem + "_1x.png")).convert("RGBA")
            w, h = im.size
            bg = Image.new("RGBA", (w * Z, h * Z), (0, 0, 0, 0))
            dd = ImageDraw.Draw(bg)
            for yy in range(0, h * Z, Z):  # checkerboard behind empty cells
                for xx in range(0, w * Z, Z):
                    g = 228 if (xx // Z + yy // Z) % 2 else 248
                    dd.rectangle([xx, yy, xx + Z, yy + Z], fill=(g, g, g, 255))
            bg.alpha_composite(im.resize((w * Z, h * Z), Image.NEAREST))
            sheet.paste(bg.convert("RGB"), (x, y + lab))
            m = r["metrics"]
            tag = "PASS" if r["pass"] else "FAIL:" + ",".join(r["failed"])
            d.text((x, y + 2), f"{r['theme']} r{r['round']}  {m['colors']}c  {tag}", fill=(0, 0, 0), font=font)
            d.text((x, y + 15), f"iso {m['isolated']} merge {m['merge_pairs']} max {m['max_share']} low {m['low_conf']}", fill=(90, 90, 90), font=font)
            x += cw + pad
        y += ch + lab + pad
    sheet.save(dest)
    print(dest, sheet.size)


if __name__ == "__main__":
    main()
