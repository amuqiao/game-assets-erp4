# /// script
# requires-python = ">=3.12"
# dependencies = ["fonttools==4.69.1", "shapely==2.2.0", "numpy==2.5.5", "scipy==1.18.1", "scikit-image==0.26.0"]
# ///
"""共用汉字排版，生成字面和沿字形连接的软包边。单位为百分之一字高。"""

import json
import sys
from pathlib import Path

import numpy as np
import shapely as geo
from fontTools.pens.basePen import BasePen
from fontTools.ttLib import TTFont
from scipy import ndimage, sparse
from scipy.sparse.linalg import spsolve
from shapely import affinity
from skimage.measure import marching_cubes


class Outline(BasePen):
    def __init__(self, glyphs):
        super().__init__(glyphs)
        self.contours = []

    def _moveTo(self, point):
        self.points = [point]

    def _lineTo(self, point):
        self.points.append(point)

    def _qCurveToOne(self, control, end):
        start = self.points[-1]
        for i in range(1, 7):
            t = i / 6
            self.points.append(
                tuple(
                    (1 - t) ** 2 * a + 2 * t * (1 - t) * b + t * t * c
                    for a, b, c in zip(start, control, end)
                )
            )

    def _closePath(self):
        if len(self.points) >= 3:
            self.contours.append(geo.Polygon(self.points).buffer(0))


def glyph(font, char, soft):
    name = font.getBestCmap().get(ord(char))
    if not name:
        raise ValueError(f"Missing glyph U+{ord(char):04X}")
    glyphs = font.getGlyphSet()
    pen = Outline(glyphs)
    glyphs[name].draw(pen)
    face = geo.symmetric_difference_all(pen.contours)
    a, b, c, d = face.bounds
    face = affinity.translate(face, -(a + c) / 2, -(b + d) / 2)
    # 一、十等留白差异明显。限制每个方向的放大率，避免把横笔拉成方块。
    limit = 113 / font["head"].unitsPerEm
    face = affinity.scale(
        face, min(limit, 92 / (c - a)), min(limit, 94 / (d - b)), origin=(0, 0)
    )
    # 按笔画密度调整增重，给“跑”“啥”等字保留内白。
    weight = min(5.3, max(0.65, (5260 - face.area) / face.length))
    closing = 1.6
    if soft:
        # 同一字框内轮廓越长，留给相邻笔画的空间越小。减少增重和封口半径。
        density = np.clip((face.length - 600) / 260, 0, 1)
        weight = min(weight, 4.9) - 0.68 * density
        closing -= 1.35 * density
    return face.buffer(weight + closing).buffer(-closing - 2.1).buffer(2.1).simplify(0.18)


def relief(shape, style):
    # 平面先以四倍精度采样。字距和镜头由矢量轮廓确定，曲面变化不触发二次排版。
    step = 1.35 if style == "rim" else 0.82
    a, b, c, d = shape.bounds
    x = np.arange(a - 9, c + 9, step)
    y = np.arange(b - 9, d + 9, step)
    z = np.arange(-26, 26, step)
    mask = geo.contains_xy(
        shape,
        np.arange(len(x) * 4)[:, None] * step / 4 + x[0],
        np.arange(len(y) * 4)[None, :] * step / 4 + y[0],
    )
    distance = (
        (ndimage.distance_transform_edt(mask) - ndimage.distance_transform_edt(~mask))
        * step
        / 4
    )
    distance = ndimage.gaussian_filter(distance, 4)[::4, ::4]
    if style == "marshmallow":
        # 窄笔画降低平滑半径，避免转角处挤掉字内的空隙。
        blur = np.clip(shape.area / shape.length * 0.6 - 1.1, 2.45, 3.6)
        distance = ndimage.gaussian_filter(distance, blur) + 0.35
    if style in ("toy", "marshmallow", "rim"):
        # 玩具字保留宽字面、短直壁，截面两端以圆弧过渡。
        r = {"toy": 5.4, "marshmallow": 7.4, "rim": 9.6}[style]
        u = r - distance[:, :, None]
        # 字面略微拱起，平直的中段保留足够宽度。
        v = (
            np.abs(z)[None, None, :]
            - (12 - r)
            - np.clip(distance[:, :, None], 0, 10) * 0.08
        )
        field = (
            np.hypot(np.maximum(u, 0), np.maximum(v, 0))
            + np.minimum(np.maximum(u, v), 0)
            - r
        )
        if style == "rim":
            # 外沿鼓起，靠近字面处缓缓收低，灯光会沿整个外圈形成一道柔和的亮边。
            field -= 1.7 * np.exp(-(((distance[:, :, None] - 8) / 4) ** 2))
    elif style == "candy":
        # 固定笔画边界，解均匀压力下的膜方程。交汇处自然鼓起，细笔画保留凹槽。
        inside = distance > 0
        n, m = inside.shape
        laplace = sparse.diags(
            [-1.0, -1.0, 4.0, -1.0, -1.0],
            [-m, -1, 0, 1, m],
            shape=(n * m, n * m),
            format="csr",
        )
        keep = inside.ravel()
        height2 = np.minimum(distance, 0) * 17
        height2[inside] = spsolve(
            laplace[keep][:, keep], np.full(inside.sum(), 2 * step**2)
        )
        height2 = ndimage.gaussian_filter(height2, 2.4)
        field = (z[None, None, :] / 1.04) ** 2 - height2[:, :, None]
    else:
        raise ValueError("Unsupported profile")
    if any(np.take(field, [0, -1], axis=axis).min() <= 0 for axis in range(3)):
        raise ValueError("Title exceeds mesh volume")
    vertices, faces, _, _ = marching_cubes(
        field,
        0,
        spacing=(step,) * 3,
        gradient_direction="ascent",
        allow_degenerate=False,
    )
    vertices += (x[0], y[0], z[0])
    # 同一个正交视角略微露出厚度。深度越大，向下露出的侧面越多。
    vertices[:, 1] += vertices[:, 2] * (0.215 if style == "marshmallow" else 0.32)
    vertices[:, 0] += vertices[:, 2] * 0.08
    if style == "rim":
        vertices[:, 2] -= 16
        vertices[:, 1] -= 2
    v0, v1, v2 = vertices[faces].transpose(1, 0, 2)
    if np.sum(np.cross(v0, v1) * v2) < 0:
        faces = faces[:, ::-1]
    return np.round(vertices.astype(float), 5).tolist(), faces.tolist()


def line(text, font, soft):
    cursor = 0
    letters = []
    count = len(text)
    gap = 6 if soft else 10
    for i, char in enumerate(text):
        u = i / (count - 1) * 2 - 1
        scale = 1.05 if i in (0, count - 1) else 0.93
        face = affinity.scale(glyph(font, char, soft), scale, scale, origin=(0, 0))
        face = affinity.rotate(face, -6 * u + (2 if i % 2 else -2), origin=(0, 0))
        # 沿相邻字的实际轮廓收字距，遇到“了”“个”也能穿插留白。
        y = 9 * (1 - u * u) + 4 * u + (1 if i % 2 else -1) * 2
        face = affinity.translate(face, 0, y)
        if i:
            lo, hi = cursor + 80, cursor + 132
            for _ in range(10):
                mid = (lo + hi) / 2
                if letters[-1].distance(affinity.translate(face, mid)) < gap:
                    lo = mid
                else:
                    hi = mid
            cursor = hi
        letters.append(affinity.translate(face, cursor))
    left, _, right, _ = geo.total_bounds(letters)
    center = (left + right) / 2 if soft else cursor / 2
    return [affinity.translate(g, -center) for g in letters]


def soft_outline(letters):
    # 连接分离笔画的最近点，避免“一”“八”等稀疏字在边缘断开。
    shape = geo.union_all([g.buffer(15) for g in letters])
    while shape.geom_type == "MultiPolygon":
        first, *others = shape.geoms
        bridge = geo.shortest_line(first, geo.union_all(others))
        shape = shape.union(bridge.buffer(10))
    # 填满字内反白，圆滑收拢相邻字之间的尖角。
    return geo.Polygon(shape.buffer(14).buffer(-14).exterior)


def build(text, font, style):
    soft = style == "marshmallow"
    split = (len(text) + 1) // 2 if soft and len(text) > 5 else len(text)
    letters = line(text[:split], font, soft)
    if split < len(text):
        lower = line(text[split:], font, soft)
        # 以实际轮廓计算行距，短行居中，保留笔画间隙。
        top = geo.union_all(letters)
        bottom = geo.union_all(lower)
        dy = top.bounds[1] - bottom.bounds[3] - 6
        for _ in range(16):
            if top.distance(affinity.translate(bottom, 0, dy + 1)) < 6:
                break
            dy += 1
        letters.extend(affinity.translate(g, 0, dy) for g in lower)
    parts = []

    def add(label, shape, profile, color):
        points, faces = relief(shape, profile)
        parts.append({"label": label, "points": points, "faces": faces, "color": color})

    for i, (char, g) in enumerate(zip(text, letters)):
        if soft:
            color = "cream" if i >= min(split, len(text) - 1) else "peach"
        else:
            color = "coral" if i == len(text) - 1 else "gold"
        add(f"{i + 1}·{char}", g, style, color)
    bounds = geo.total_bounds(letters)
    if soft:
        rim = soft_outline(letters)
        add("紫莓软边", rim, "rim", "berry")
        bounds = geo.total_bounds([rim])
    return {
        "text": text,
        "style": style,
        "parts": parts,
        "bounds": bounds.tolist(),
    }


if __name__ == "__main__":
    title, style, source, dest = sys.argv[1:]
    with TTFont(source) as font:
        model = build(title, font, style)
    Path(dest, "mesh.json").write_text(
        json.dumps(model, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )
