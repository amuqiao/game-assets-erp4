"""Rasterize a grid SVG (viewBox = W x H beads) and run the bead-art checks.

Usage: python3 -I check.py <svg> <outdir>
  svg name must be <theme>_r<round>.svg; the preset is read from the viewBox.
Outputs in outdir: <theme>_r<k>.json, <theme>_r<k>_preview.png (zoomed, grid lines),
  <theme>_r<k>_1x.png (1 px = 1 bead), <theme>_r<k>_feedback.txt (failed checks, for the revision prompt).

Rasterizer: pure Python, 4x4 sub-samples per cell, topmost shape wins (nonzero fill rule);
cell = majority sample (ties -> sample nearest the centre). Cross-check against headless Chromium
(../../scripts/rasterize.py, mode A vote) is recorded as `chromium_agreement`.
"""
import importlib.util, json, os, re, site, sys
import xml.etree.ElementTree as ET
from collections import Counter

sys.path.append(site.getusersitepackages())
from PIL import Image, ImageDraw  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
PALETTE = {"#1c1c22": "black", "#4a4a55": "dark gray", "#9a9aa3": "gray", "#f5f4ee": "white",
           "#f3dfae": "cream", "#f6b48f": "peach", "#be8c58": "tan", "#8a5530": "brown",
           "#4e2e1c": "dark brown", "#e0332e": "red", "#8c1f2a": "maroon", "#f27ba6": "pink",
           "#f9c3d3": "light pink", "#f58a1f": "orange", "#f9d22b": "yellow", "#a6d63c": "lime",
           "#3caa4a": "green", "#1f6b3a": "dark green", "#2bb3a8": "teal", "#69c3f0": "sky blue",
           "#2f6fd6": "blue", "#22327a": "navy", "#8a4cc4": "purple", "#c4a7e6": "lavender",
           "#ca6d3c": "rust"}
RGB = {k: (int(k[1:3], 16), int(k[3:5], 16), int(k[5:7], 16)) for k in PALETTE}
PRESETS = {  # (W,H): (mode, N, lo, hi, share limit)
    (17, 18): ("single", 3, 2, 3, 0.70), (24, 28): ("scene", 6, 4, 6, 0.35),
    (30, 32): ("scene", 8, 6, 9, 0.35), (38, 42): ("scene", 11, 8, 12, 0.35),
    (38, 52): ("scene", 16, 10, 17, 0.35)}
SS = 4
NS = "{http://www.w3.org/2000/svg}"


# ---------- parsing ----------
def nums(s):
    return [float(v) for v in re.findall(r"-?\d+(?:\.\d+)?", s)]


def is_int(v):
    return abs(v - round(v)) < 1e-9


def is_half(v):
    return abs(v * 2 - round(v * 2)) < 1e-9


def parse(path):
    root = ET.parse(path).getroot()
    vb = nums(root.get("viewBox", ""))
    if len(vb) != 4 or vb[0] or vb[1]:
        raise SystemExit(f"bad viewBox in {path}")
    W, H = int(vb[2]), int(vb[3])
    shapes, errors = [], []
    for k in ("width", "height", "transform", "style"):
        if root.get(k):
            errors.append(f"<svg> must not have attribute {k}")

    def walk(el, obj):
        for ch in el:
            tag = ch.tag.replace(NS, "")
            if tag == "g":
                walk(ch, ch.get("data-obj") or obj)
                continue
            for k in ("transform", "stroke", "opacity", "fill-opacity", "style"):
                if ch.get(k):
                    errors.append(f"<{tag}> has forbidden attribute {k}")
            fill = (ch.get("fill") or "").lower()
            idx = len(shapes)
            o = obj or f"_{tag}{idx}"
            if fill not in PALETTE:
                errors.append(f"<{tag}> #{idx} fill {fill!r} is not a palette colour")
            if tag == "rect":
                x, y = float(ch.get("x", 0)), float(ch.get("y", 0))
                w, h = float(ch.get("width")), float(ch.get("height"))
                if not all(map(is_int, (x, y, w, h))):
                    errors.append(f"rect #{idx} ({o}) has non-integer coordinates")
                shapes.append(dict(kind="rect", box=(x, y, x + w, y + h), fill=fill, obj=o))
            elif tag == "circle":
                cx, cy, r = float(ch.get("cx", 0)), float(ch.get("cy", 0)), float(ch.get("r"))
                if not all(map(is_half, (cx, cy, r))):
                    errors.append(f"circle #{idx} ({o}) coordinates not integer or .5")
                shapes.append(dict(kind="circle", c=(cx, cy, r), box=(cx - r, cy - r, cx + r, cy + r), fill=fill, obj=o))
            elif tag in ("polygon", "path"):
                if tag == "polygon":
                    v = nums(ch.get("points"))
                    rings = [list(zip(v[0::2], v[1::2]))]
                else:
                    d = ch.get("d")
                    if re.search(r"[^MLHVZ0-9\s,.\-]", d):
                        errors.append(f"path #{idx} ({o}) uses commands other than absolute M/L/H/V/Z")
                    rings = path_rings(d)
                pts = [p for r in rings for p in r]
                if not all(is_int(a) and is_int(b) for a, b in pts):
                    errors.append(f"{tag} #{idx} ({o}) has non-integer coordinates")
                xs, ys = [p[0] for p in pts], [p[1] for p in pts]
                shapes.append(dict(kind="poly", rings=rings, box=(min(xs), min(ys), max(xs), max(ys)), fill=fill, obj=o))
            else:
                errors.append(f"element <{tag}> is not allowed")

    walk(root, None)
    return W, H, shapes, errors


def path_rings(d):
    toks = re.findall(r"[MLHVZmlhvz]|-?\d+(?:\.\d+)?", d)
    rings, cur, x, y, cmd, i = [], [], 0.0, 0.0, None, 0
    while i < len(toks):
        t = toks[i]
        if t.isalpha():
            cmd = t.upper(); i += 1
            if cmd == "Z":
                if cur: rings.append(cur)
                cur = []
            continue
        if cmd in ("M", "L"):
            x, y = float(toks[i]), float(toks[i + 1]); i += 2
            if cmd == "M" and cur:
                rings.append(cur); cur = []
            cur.append((x, y))
            if cmd == "M": cmd = "L"
        elif cmd == "H":
            x = float(t); i += 1; cur.append((x, y))
        elif cmd == "V":
            y = float(t); i += 1; cur.append((x, y))
        else:
            i += 1
    if cur: rings.append(cur)
    return rings


# ---------- rasterize ----------
def winding(rings, px, py):
    wn = 0
    for ring in rings:
        n = len(ring)
        for k in range(n):
            (x1, y1), (x2, y2) = ring[k], ring[(k + 1) % n]
            if y1 <= py:
                if y2 > py and (x2 - x1) * (py - y1) - (px - x1) * (y2 - y1) > 0: wn += 1
            elif y2 <= py and (x2 - x1) * (py - y1) - (px - x1) * (y2 - y1) < 0: wn -= 1
    return wn != 0


def hit(s, px, py):
    x0, y0, x1, y1 = s["box"]
    if not (x0 <= px <= x1 and y0 <= py <= y1): return False
    if s["kind"] == "rect": return x0 <= px < x1 and y0 <= py < y1
    if s["kind"] == "circle":
        cx, cy, r = s["c"]; return (px - cx) ** 2 + (py - cy) ** 2 < r * r
    return winding(s["rings"], px, py)


def rasterize(W, H, shapes):
    grid, objs, shares = [], [], []
    offs = [((i + 0.5) / SS, (j + 0.5) / SS) for j in range(SS) for i in range(SS)]
    for y in range(H):
        row, orow = [], []
        for x in range(W):
            samples = []
            for dx, dy in offs:
                top = None
                for s in reversed(shapes):
                    if hit(s, x + dx, y + dy): top = s; break
                samples.append((top["fill"], top["obj"]) if top else (".", None))
            c = Counter(f for f, _ in samples)
            best = max(c.values())
            cands = [f for f, n in c.items() if n == best]
            if len(cands) > 1:  # tie -> nearest-centre sample among candidates
                order = sorted(range(len(offs)), key=lambda k: (offs[k][0] - .5) ** 2 + (offs[k][1] - .5) ** 2)
                f = next(samples[k][0] for k in order if samples[k][0] in cands)
            else:
                f = cands[0]
            o = Counter(ob for ff, ob in samples if ff == f).most_common(1)[0][0]
            row.append(f); orow.append(o); shares.append(best / len(samples))
        grid.append(row); objs.append(orow)
    return grid, objs, shares


def chromium_grid(svg, W, H):
    spec = importlib.util.spec_from_file_location("rz", os.path.join(HERE, "..", "..", "scripts", "rasterize.py"))
    rz = importlib.util.module_from_spec(spec); spec.loader.exec_module(rz)
    tmp = os.path.join(HERE, "_chromium_tmp.png")
    img = rz.render(svg, W * rz.SCALE, H * rz.SCALE, tmp)
    g, _ = rz.vote(img, W, H, rz.SCALE)
    os.remove(tmp)
    return [["." if k == "." else rz.PALETTE[k].lower() for k in row] for row in g]


# ---------- checks ----------
def analyse(W, H, shapes, errors, grid, objs, shares):
    mode, N, lo, hi, share_lim = PRESETS[(W, H)]
    cells = W * H
    cnt = Counter(f for row in grid for f in row)
    empty = cnt.pop(".", 0)
    beads = cells - empty
    colors = len(cnt)
    nb4 = lambda x, y: [(xx, yy) for xx, yy in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)) if 0 <= xx < W and 0 <= yy < H]
    isolated = [(x, y, PALETTE[grid[y][x]]) for y in range(H) for x in range(W)
                if grid[y][x] != "." and all(grid[yy][xx] != grid[y][x] for xx, yy in nb4(x, y))]
    merges = {}
    for y in range(H):
        for x in range(W):
            f = grid[y][x]
            if f == ".": continue
            for xx, yy in ((x + 1, y), (x, y + 1)):
                if xx < W and yy < H and grid[yy][xx] == f and objs[yy][xx] != objs[y][x]:
                    key = tuple(sorted((objs[y][x], objs[yy][xx]))) + (PALETTE[f],)
                    merges.setdefault(key, []).append((x, y))
    vis = Counter(o for row in objs for o in row if o)
    hidden = sorted({s["obj"] for s in shapes} - {o for o, n in vis.items() if n >= 2})
    low = [(i % W, i // W) for i, s in enumerate(shares) if s < 0.6]
    share_base = beads if mode == "single" else cells
    top_color, top_n = (cnt.most_common(1)[0] if cnt else ("-", 0))
    max_share = top_n / share_base if share_base else 0
    iso_lim = max(2, int(cells * 0.005))
    checks = {
        "syntax": {"pass": not errors, "errors": errors},
        "colors_in_range": {"pass": lo <= colors <= hi, "colors": colors, "range": [lo, hi], "N": N, "eq_N": colors == N},
        "empty": ({"pass": empty == 0, "empty": empty} if mode == "scene" else
                  {"pass": 0.45 <= beads / cells <= 0.85, "empty": empty, "bead_ratio": round(beads / cells, 3)}),
        "isolated": {"pass": len(isolated) <= iso_lim, "count": len(isolated), "limit": iso_lim, "cells": isolated[:20]},
        "merge": {"pass": not merges, "pairs": [{"objs": list(k[:2]), "color": k[2], "edges": len(v), "at": v[0]} for k, v in merges.items()]},
        "max_share": {"pass": max_share <= share_lim, "color": PALETTE.get(top_color, top_color), "share": round(max_share, 3), "limit": share_lim},
        "low_conf": {"pass": len(low) <= cells * 0.03, "count": len(low), "limit": int(cells * 0.03), "cells": low[:20]},
        "hidden": {"pass": not hidden, "objects": hidden},
    }
    metrics = {"size": f"{W}x{H}", "mode": mode, "colors": colors, "N": N, "beads": beads, "empty": empty,
               "per_color": {PALETTE[k]: v for k, v in cnt.most_common()}, "isolated": len(isolated),
               "merge_pairs": len(merges), "max_share": round(max_share, 3), "low_conf": len(low),
               "shapes": len(shapes), "objects": len({s["obj"] for s in shapes})}
    return checks, metrics


def feedback(checks):
    out = []
    for name, c in checks.items():
        if c["pass"]: continue
        if name == "syntax": out += [f"- syntax: {e}" for e in c["errors"]]
        elif name == "colors_in_range": out.append(f"- colors: {c['colors']} distinct colours after rasterizing, must be within {c['range']} (target {c['N']}).")
        elif name == "empty": out.append(f"- empty: {c['empty']} transparent cells; " + ("scene must cover every cell." if "bead_ratio" not in c else f"bead ratio {c['bead_ratio']} must be 0.45-0.85."))
        elif name == "isolated": out.append(f"- isolated: {c['count']} single cells with no same-colour neighbour (limit {c['limit']}): " + ", ".join(f"({x},{y}) {col}" for x, y, col in c["cells"]))
        elif name == "merge": out += [f"- merge: objects {p['objs'][0]!r} and {p['objs'][1]!r} touch with the same colour {p['color']} ({p['edges']} edges, e.g. at cell {tuple(p['at'])}); recolour one of them." for p in c["pairs"]]
        elif name == "max_share": out.append(f"- max_share: {c['color']} covers {c['share']:.0%} (limit {c['limit']:.0%}); break it up with another tone or pattern.")
        elif name == "low_conf": out.append(f"- low_conf: {c['count']} cells are split between colours (limit {c['limit']}), e.g. " + ", ".join(f"({x},{y})" for x, y in c["cells"][:10]) + "; align edges to integer cells.")
        elif name == "hidden": out.append(f"- hidden: objects {c['objects']} show fewer than 2 cells.")
    return "\n".join(out)


def save_preview(grid, path, z=16):
    H, W = len(grid), len(grid[0])
    im = Image.new("RGB", (W * z + 1, H * z + 1), (255, 255, 255))
    d = ImageDraw.Draw(im)
    for y, row in enumerate(grid):
        for x, f in enumerate(row):
            x0, y0 = x * z, y * z
            if f == ".":  # checkerboard for empty
                for qy in range(2):
                    for qx in range(2):
                        g = 236 if (qx + qy) % 2 else 252
                        d.rectangle([x0 + qx * z // 2, y0 + qy * z // 2, x0 + (qx + 1) * z // 2, y0 + (qy + 1) * z // 2], fill=(g, g, g))
            else:
                d.rectangle([x0, y0, x0 + z, y0 + z], fill=RGB[f])
    for x in range(W + 1):
        d.line([(x * z, 0), (x * z, H * z)], fill=(60, 60, 60) if x % 5 == 0 else (150, 150, 150))
    for y in range(H + 1):
        d.line([(0, y * z), (W * z, y * z)], fill=(60, 60, 60) if y % 5 == 0 else (150, 150, 150))
    im.save(path)


def save_1x(grid, path):
    H, W = len(grid), len(grid[0])
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    for y, row in enumerate(grid):
        for x, f in enumerate(row):
            if f != ".": im.putpixel((x, y), RGB[f] + (255,))
    im.save(path)


def main():
    svg, out = sys.argv[1], sys.argv[2]
    stem = os.path.splitext(os.path.basename(svg))[0]
    m = re.fullmatch(r"(.+)_r(\d+)", stem)
    if not m: raise SystemExit("svg name must be <theme>_r<k>.svg")
    W, H, shapes, errors = parse(svg)
    if (W, H) not in PRESETS: raise SystemExit(f"{W}x{H} is not a preset")
    grid, objs, shares = rasterize(W, H, shapes)
    checks, metrics = analyse(W, H, shapes, errors, grid, objs, shares)
    cg = chromium_grid(svg, W, H)
    metrics["chromium_agreement"] = round(sum(a == b for ra, rb in zip(grid, cg) for a, b in zip(ra, rb)) / (W * H), 4)
    passed = all(c["pass"] for c in checks.values())
    failed = [k for k, c in checks.items() if not c["pass"]]
    res = {"theme": m.group(1), "round": int(m.group(2)), "svg": os.path.abspath(svg), "pass": passed,
           "failed": failed, "metrics": metrics, "checks": checks, "grid": ["".join(
               "." if f == "." else "abcdefghijklmnopqrstuvwxy"[list(PALETTE).index(f)] for f in row) for row in grid]}
    json.dump(res, open(os.path.join(out, stem + ".json"), "w"), ensure_ascii=False, indent=1)
    save_preview(grid, os.path.join(out, stem + "_preview.png"))
    save_1x(grid, os.path.join(out, stem + "_1x.png"))
    open(os.path.join(out, stem + "_feedback.txt"), "w").write(feedback(checks))
    print(f"{stem}: {'PASS' if passed else 'FAIL ' + ','.join(failed)} | colors {metrics['colors']}/{metrics['N']} empty {metrics['empty']} "
          f"iso {metrics['isolated']} merge {metrics['merge_pairs']} max {metrics['max_share']} low {metrics['low_conf']} chrome {metrics['chromium_agreement']}")
    fb = feedback(checks)
    if fb: print(fb)


if __name__ == "__main__":
    main()
