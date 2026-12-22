"""月桂茶会。月下的白兔趴在金边茶盏上，花扣呼应耳畔的桂花。"""

from math import cos, pi, sin, tau

import bpy
from studio import arc, dot, mat, ova, pos, rails, rect

PORCELAIN = "FFF8DD"
GILT = "FFD161"
HONEY = "F9AD26"
JADE = "087965"
PETAL = "FFF6C8"
BERRY = "E94D5A"
NIGHT = "064C51"


def vessel(name, x, depth, profile):
    """旋出器身。每一圈的颜色用于它与下一圈之间的釉面。"""
    mesh = bpy.data.meshes.new(name)
    n = 64
    colors = list(dict.fromkeys(c for _, _, c in profile))
    for c in colors:
        mesh.materials.append(mat(c))
    verts = [
        pos(x + r * cos(tau * i / n), y, depth + r * sin(tau * i / n))
        for y, r, _ in profile
        for i in range(n)
    ]
    faces = []
    for j in range(len(profile) - 1):
        for i in range(n):
            k = j * n + i
            q = j * n + (i + 1) % n
            faces.append((k, k + n, q + n, q))
    mesh.from_pydata(verts, [], faces)
    for f in mesh.polygons:
        f.use_smooth = True
        f.material_index = colors.index(profile[f.index // n][2])
    bpy.context.scene.collection.objects.link(bpy.data.objects.new(name, mesh))


def leaf(x, y, r, angle, depth, color):
    # 叶脉贴合叶面弧度。
    ova(x, y, 0.43 * r, r, color, depth, 0.32 * r, angle)
    ova(x, y, 0.055 * r, 0.77 * r, "B2DB73", depth + 0.245 * r, 0.12 * r, angle)


def blossom(x, y, r, depth, paint=PETAL):
    for j in range(5):
        a = j * tau / 5 + 0.23
        ova(
            x + r * 0.54 * sin(a),
            y - r * 0.54 * cos(a),
            r * 0.37,
            r * 0.50,
            paint,
            depth,
            0.28 * r,
            a,
        )
    ova(x, y, 0.38 * r, 0.38 * r, HONEY, depth + 0.22 * r, 0.3 * r)
    ova(x - r * 0.13, y - r * 0.13, r * 0.12, r * 0.12, "FFF7BC", depth + 0.49 * r)


def jewel(x, y, r, z):
    dot(x, y, r, "8C521A", z)
    dot(x, y, r * 0.93, GILT, z + 1.6)
    ova(x, y, r * 0.74, r * 0.74, "00947F", z + 3, r * 0.43)
    ova(
        x - r * 0.23,
        y - r * 0.26,
        r * 0.19,
        r * 0.14,
        "C3FFEA",
        z + 3 + r * 0.4,
        0.5,
        0.7,
    )


def clasp(x, side):
    # 纵线贯穿中段，两端压在扣后。下端花叶全部处于固定底饰。
    rect(x - side * 6.7, 253, 1.25, 364, GILT, 14, 0.59, 1.4)
    for y in (74, 431):
        rect(x, y, 21, 3.6, GILT, 15, 1.6, 4)
        jewel(x, y, 4.8, 17)
    for i in (-1, 1):
        leaf(x + 5.3 * i, 442, 6.9, -i * 0.61, 16, "55D49F")
        leaf(x + 4 * i, 454, 6.6, i * 0.66, 16, "1ABCA0")
    dot(x, 448, 8.5, GILT, 18)
    blossom(x, 448, 7.9, 20)


def sparkle(x, y, r, z=0):
    for a in (0, pi / 2):
        ova(x, y, 0.23 * r, r, "FFF7BC", z, 0.44, a)
    ova(x, y, r * 0.4, r * 0.4, "FFF7BC", z + 0.4)


def moon():
    # 沿弧线放样，弯月两端平滑收尖。
    curve = bpy.data.curves.new("弯月", "CURVE")
    curve.dimensions = "3D"
    curve.bevel_depth = 3.35 / 50
    curve.bevel_resolution = 5
    curve.use_fill_caps = True
    spline = curve.splines.new("POLY")
    spline.points.add(48)
    for i, pt in enumerate(spline.points):
        a = 0.48 + pi * 1.31 * i / 48
        pt.co = (*pos(243 + 8.5 * cos(a), 15 + 8.5 * sin(a), 5), 1)
        pt.radius = 0.055 + sin(i * pi / 48) ** 0.82
    curve.materials.append(mat("FFC044"))
    bpy.context.scene.collection.objects.link(bpy.data.objects.new("弯月", curve))
    sparkle(247, 11, 3.15, 7)


def festoon():
    # 左侧上移给关号让位，右侧的垂链止于茶壶上方。
    for sign in (-1, 1):

        def position(t, side=sign):
            return (
                195 + side * (180 - 108 * t),
                -5 + (18 if side == -1 else 19) * sin(pi * t),
            )

        arc([position(t / 8) for t in range(9)], 0.62, GILT, -4.5)
        for t in (0.23, 0.38, 0.53, 0.68, 0.83):
            x, y = position(t)
            ova(x, y, 1.52, 1.52, GILT, -3)
        for t in (0.38, 0.68) if sign < 0 else (0.38, 0.61):
            x, y = position(t)
            arc([(x, y), (x, y + 4)], 0.48, HONEY, -4)
            sparkle(x, y + 5.2, 2.9, -2)
    for x, y, r in [
        (44, 32, 1.4),
        (69, 5, 1.4),
        (114, 15, 1.8),
        (127, 29, 1.5),
        (160, 7, 1.4),
        (229, 31, 1.65),
        (261, 7, 1.65),
        (324, 26, 1.35),
        (346, 31, 1),
    ]:
        ova(x, y, r, r, "FFE887", -3)
    sparkle(111, 30, 3.9)
    sparkle(329, 37, 3.1)
    moon()


def garland():
    for sign in (-1, 1):
        for i, (u, y, r, a) in enumerate(
            [
                (5, 7, 19, 0.54),
                (26, 6, 16, 1.21),
                (9, 23, 16, -0.8),
                (27, 28, 13, 1.1),
                (7, 46, 15, 0.47),
                (28, 50, 14, 1.15),
                (45, 48, 10, -1.1),
                (57, 56, 11, 1.32),
                (127, 54, 11, 0.84),
                (154, 54, 11, -0.7),
            ]
        ):
            x = 195 + sign * (195 - u)
            leaf(
                x,
                y,
                r,
                -sign * a,
                10 + i % 3 * 2,
                ["1A9C76", "6EC970", "1CBE96"][i % 3],
            )
        for u, y, r in [
            (15, 15, 10),
            (32, 33, 6.3),
            (11, 54, 8.6),
            (48, 55, 5.6),
            (118, 54, 5.6),
        ]:
            blossom(195 + sign * (195 - u), y, r, 23)
        for u, y in [(26, 17), (6, 35), (38, 49), (112, 52)]:
            ova(195 + sign * (195 - u), y, 3.1, 3.1, "F78348", 20)
    # 象牙色花边与细金沿只覆盖顶梁。
    rect(195, 56, 343, 10, PORCELAIN, 7, 4.9, 11)
    for i in range(23):
        ova(41 + i * 14, 57, 7.6, 6.4, PORCELAIN, 8, 5)
    rect(195, 53.3, 345, 3.5, GILT, 12, 1.65, 5)
    rect(195, 50.5, 345, 3.5, JADE, 11, 1.65, 5)


def sweets(x):
    ova(x, 55, 22, 3.3, JADE, 18, 7)
    ova(x, 53.7, 21, 2.1, GILT, 19, 6)
    for dx, y, r, c, a in [
        (0, 47, 17, "52C89C", 0.04),
        (-3, 36, 15, "FF8C9C", -0.14),
        (1, 25.9, 13.5, "FFC764", 0.13),
    ]:
        for dy in (-3.1, 3.1):
            ova(x + dx - dy * sin(a), y + dy * cos(a), r, 3.8, c, 22, r * 0.55, a)
        ova(x + dx, y, r * 0.97, 2.2, PORCELAIN, 23, r * 0.55, a)
    arc([(x + 1, 15), (x + 2, 10), (x + 6, 7)], 0.8, JADE, 25)
    ova(x + 1, 15, 5.5, 5.5, BERRY, 26)
    leaf(x + 8, 10, 5.1, 1.2, 27, "6CC661")


def teapot():
    x = 291
    arc([(x + 12, 33), (x + 25, 28), (x + 28, 38), (x + 16, 48)], 2.6, GILT, 13)
    arc([(x - 13, 43), (x - 22, 38), (x - 27, 30), (x - 33, 29)], 4, PORCELAIN, 14)
    ova(x - 33, 28, 5, 1.9, GILT, 16, 3, -0.25)
    vessel(
        "桂花壶",
        x,
        18,
        [
            (54, 0, GILT),
            (54, 11, GILT),
            (52, 12, PORCELAIN),
            (50, 15, PORCELAIN),
            (46, 18, PORCELAIN),
            (40, 19, PORCELAIN),
            (34, 17, PORCELAIN),
            (29, 12, GILT),
            (27, 12, JADE),
            (26, 14, JADE),
            (23, 11, JADE),
            (21, 6, GILT),
            (21, 0, GILT),
        ],
    )
    ova(x, 18.8, 4.6, 3.3, GILT, 19)
    for i in (-1, 1):
        leaf(x + 7 * i, 41, 5.6, -i * 0.85, 36, JADE)
    blossom(x, 39, 5.6, 38, "FFC052")
    ova(x - 28, 21, 2.1, 2.5, PORCELAIN, 14)
    ova(x - 25, 15, 1.5, 1.6, PORCELAIN, 14)


def bunny():
    x = 195
    fur = "FFF7E8"
    cocoa = "482335"
    # 一只耳朵向右弯折，左耳边有一簇桂花和缎带。
    for dx, y, angle in [(-12, 14.7, -0.30), (12, 15.7, 0.4)]:
        ova(x + dx, y, 6.5, 14.6, fur, 26, 5.6, angle)
        ova(x + dx, y, 3.4, 10.5, "FFAB99", 29.7, 2.4, angle)
    ova(216, 8, 9, 5, fur, 30, 5, 0.44)
    ova(x, 31.2, 23, 16.7, fur, 29, 14)
    for i in (-1, 1):
        ova(x + i * 11.5, 36, 12.5, 9, fur, 30, 10)
        ex = x + 9.6 * i
        ova(ex, 30.6, 2.42, 3.3, cocoa, 42.2, 2.5)
        ova(ex - 0.65, 29.5, 0.84, 0.94, "FFFFFF", 44.55, 0.58)
        ova(ex + 0.58, 31.87, 0.42, 0.42, "FFE396", 44.42, 0.35)
        ova(x + 15.6 * i, 36, 3.8, 2.1, "FF9587", 39.4, 1.3)
        arc([(x, 36), (x + 2.05 * i, 37.75), (x + 4.1 * i, 36.5)], 0.64, cocoa, 44)
    ova(x, 34.4, 2, 1.4, "B65754", 44, 1.1)
    ova(x - 0.43, 34, 0.61, 0.35, "FFD6AF", 45)
    for i in (-1, 1):
        ova(177 + 5 * i, 18, 5.8, 4.3, BERRY, 36, 3, -i * 0.52)
    blossom(177, 18, 4.7, 39)
    # 杯耳与金线，杯面中央压一枚叶芽纹章。
    arc([(220, 45), (234, 43), (234, 52), (220, 56)], 2.8, GILT, 35)
    ova(x, 62, 34, 3.1, PORCELAIN, 35, 16)
    ova(x, 61, 31, 2.4, GILT, 36, 12)
    vessel(
        "金边茶盏",
        x,
        27,
        [
            (62, 0, GILT),
            (62, 17, GILT),
            (60, 18, JADE),
            (58, 22, JADE),
            (54, 26, JADE),
            (49, 29, JADE),
            (46, 30, GILT),
            (44.4, 30.7, PORCELAIN),
            (42.4, 31, GILT),
            (41, 30.3, GILT),
            (41.4, 28, NIGHT),
            (44, 27, NIGHT),
        ],
    )
    for i in (-1, 1):
        ova(x + i * 16, 44, 7.3, 5.9, fur, 55, 6.2, i * 0.11)
        for j in (-1, 0, 1):
            ova(x + i * 16 + 3.4 * j, 46.4, 2.35, 2.95, fur, 59.4, 2.3)
        ova(x + i * 4.3, 53, 4.6, 2, GILT, 56, 1.4, -i * 0.56)
    ova(x, 50, 1.88, 3.65, "FFE182", 56, 1.35)


def build():
    rails(
        (
            "06534B",
            "29B492",
            "178573",
            "084D46",
            "07535B",
            "FFD875",
            "43B293",
            "13977B",
        ),
        clasp,
    )
    festoon()
    garland()
    sweets(142)
    teapot()
    bunny()
