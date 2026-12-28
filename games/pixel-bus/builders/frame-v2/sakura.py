"""樱灯祭。暮色里的小熊猫趴在朱漆横梁上，团子、灯笼与鸟居沿花枝排开。"""

from math import cos, pi, sin, tau

from studio import arc, dot, ova, rails, rect, sparkle, vessel

GILT = "FFD161"
HONEY = "F9AD26"
LACQUER = "C92B35"
WINE = "6E1B33"
PETAL = "FFE4EC"
ROSE = "FF9DB8"
BARK = "5C3036"
CREAM = "FFF4DC"
GLOW = "FFF7BC"
SPROUT = "9CCB5A"


def blossom(x, y, r, depth, paint=PETAL, turn=0.2):
    # 每瓣由两片错开的椭圆组成，瓣尖留出樱花的缺口。
    for j in range(5):
        a = j * tau / 5 + turn
        for s in (-1, 1):
            b = a + s * 0.21
            ova(
                x + r * 0.56 * sin(b),
                y - r * 0.56 * cos(b),
                r * 0.27,
                r * 0.47,
                paint,
                depth,
                0.23 * r,
                a + s * 0.13,
            )
    ova(x, y, 0.25 * r, 0.25 * r, "F0597F", depth + 0.2 * r, 0.2 * r)
    for j in range(5):
        a = (j + 0.5) * tau / 5 + turn
        ova(
            x + r * 0.36 * sin(a),
            y - r * 0.36 * cos(a),
            r * 0.075,
            r * 0.075,
            HONEY,
            depth + 0.31 * r,
        )


def petal(x, y, r, angle, depth=0):
    ova(x, y, 0.55 * r, r, PETAL, depth, 0.35 * r, angle)


def tassel(x, y, depth, size=1):
    ova(x, y, 1.7 * size, 1.6 * size, GILT, depth + 0.6)
    for k in (-1, 0, 1):
        arc(
            [(x, y + size), (x + 1.3 * k * size, y + 6 * size)],
            0.75 * size,
            LACQUER,
            depth,
        )


def clasp(x, side):
    rect(x - side * 6.7, 253, 1.25, 364, GILT, 14, 0.59, 1.4)
    # 双股金绳扣，中央压一朵小樱花。
    for y in (76, 431):
        for dy in (-1.9, 1.9):
            rect(x, y + dy, 21, 2.7, GILT, 15, 1.3, 4)
        dot(x, y, 5.6, WINE, 17)
        blossom(x, y, 5.2, 19)
    dot(x, 448, 9.4, WINE, 16)
    dot(x, 448, 8.8, GILT, 18)
    dot(x, 448, 7.5, LACQUER, 19.5)
    blossom(x, 448, 7, 22)


def lantern(x, y, r, depth, cord):
    """纸灯笼。竹骨是贴着灯身的细环，灯芯处透出亮带。"""
    arc([(x, cord), (x, y - r)], 0.55, GILT, depth)
    h = r * 0.98
    rings = 7
    profile = [(y + h, 0, WINE), (y + h, r * 0.48, WINE)]
    for i in range(rings * 4 + 1):
        t = -1 + 2 * i / (rings * 4)
        swell = r * (0.48 + 0.52 * (1 - t * t) ** 0.62)
        crease = 0.045 * r * cos(i * pi / 2)
        tone = "FFB057" if abs(t) < 0.34 else "F4573F"
        profile.append((y - h * 0.86 * t, swell - crease, tone))
    profile += [(y - h, r * 0.48, WINE), (y - h, 0, WINE)]
    vessel("灯笼", x, depth, profile)
    for s in (-1, 1):
        ova(x, y + s * h * 0.9, r * 0.52, r * 0.13, GILT, depth, r * 0.52)
    tassel(x, y + h + 1.2, depth, r / 9)


def branches():
    for sign in (-1, 1):

        def at(u, sign=sign):
            return 195 + sign * (195 - u)

        arc([(at(-2), 40), (at(9), 26), (at(20), 15), (at(38), 8)], 2.7, BARK, 11)
        arc([(at(9), 26), (at(19), 31), (at(31), 32)], 1.7, BARK, 12)
        arc([(at(38), 8), (at(49), 6), (at(59), 9)], 1.2, BARK, 11)
        arc([(at(2), 34), (at(6), 48), (at(16), 56)], 2, BARK, 11)
        for u, y, r, tone, a in [
            (4, 7, 12, ROSE, 0.1),
            (23, 13, 11.5, PETAL, 0.5),
            (6, 28, 11.5, PETAL, 0.9),
            (43, 6, 8.2, ROSE, 0.3),
            (31, 32, 7.8, ROSE, 0.7),
            (17, 45, 8.6, ROSE, 0.2),
            (4, 55, 11, PETAL, 0.4),
            (29, 55, 9, PETAL, 0.8),
        ]:
            blossom(at(u), y, r, 20 + r * 0.2, tone, a * sign)
        for u, y in [(57, 9), (50, 11), (38, 27), (15, 20), (45, 55)]:
            ova(at(u), y, 2, 2.5, "F0769A", 17)
            ova(at(u), y - 1.9, 1.1, 1.1, SPROUT, 17.3)
        for u, y, a in [(14, 4, 1.1), (34, 18, -0.8), (18, 35, 0.8), (42, 50, 1.2)]:
            ova(at(u), y, 2.1, 5.2, SPROUT, 16, 1.4, a * sign)


def dusk():
    # 落日衬在鸟居后，近山压住横梁背板，底边收在漆梁后。
    ova(291, 27, 22, 22, "FFE0A3", -5, 3)
    for x, y, rx, ry, z, c in [
        (72, 47, 62, 11, 4, "D9668C"),
        (170, 46, 72, 14, 4, "D9668C"),
        (248, 47, 50, 12, 4, "D9668C"),
        (338, 46, 64, 14, 4, "D9668C"),
        (112, 50, 60, 9, 7, "B84A78"),
        (222, 50, 66, 9, 7, "B84A78"),
        (318, 51, 70, 8, 7, "B84A78"),
    ]:
        ova(x, y, rx, ry, c, z, 3)
    for x, y, w in [(262, 15, 8), (322, 20, 8), (88, 33, 9)]:
        for k in (-1, 0, 1):
            ova(x + k * w * 0.7, y - (k == 0) * 1.8, w * 0.66, 3, "FFE9E4", 2, 2)
    for x, y, r, a in [
        (73, 21, 2.7, 0.7),
        (92, 16, 2.3, -0.5),
        (161, 9, 2.6, 0.4),
        (166, 25, 2.2, 1.3),
        (229, 7, 2.4, -0.9),
        (258, 37, 2.4, 0.9),
        (246, 6, 2, 0.3),
        (339, 42, 2.3, -0.4),
    ]:
        petal(x, y, r, a, 9)


def beam():
    # 朱漆横梁、金线与半圆暖帘。暖帘留在清空线以上。
    for i in range(19):
        x = 33 + i * 18
        ova(x, 58, 9.4, 7.8, CREAM if i % 2 else "F7738B", 7, 4)
        if i % 2:
            ova(x, 62, 1.7, 1.7, LACQUER, 11)
    rect(195, 54.5, 352, 7.5, LACQUER, 10, 3, 10)
    rect(195, 51, 352, 2.2, GILT, 13, 1, 5)
    rect(195, 58.2, 352, 1.5, GILT, 14, 0.7, 4)


def dango():
    x = 139
    ova(x, 53.5, 25, 3.2, WINE, 17, 9)
    ova(x, 52, 24, 2.1, GILT, 18, 8.6)
    ova(x, 51.2, 21.5, 1.6, CREAM, 19, 8)
    # 前后两串，右侧矮串略微错开。
    for dx, top, tilt, z in [(-7, 6, -0.13, 23), (9, 14, 0.17, 25)]:
        foot = x + dx
        length = 48 - top
        arc(
            [(foot, 49), (foot + sin(tilt) * length, 49 - cos(tilt) * length)],
            0.95,
            "D79B57",
            z,
        )
        for k, tone in enumerate([SPROUT, CREAM, "FF92AE"]):
            s = 7 + k * 11.2 * (0.95 if dx > 0 else 1)
            r = 6.9 if dx < 0 else 6.2
            cx, cy = foot + sin(tilt) * s, 49 - cos(tilt) * s
            ova(cx, cy, r, r * 0.92, tone, z, r * 0.92, tilt)
            ova(cx - r * 0.35, cy - r * 0.4, 1.4, 0.9, "FFFFFF", z + r * 0.75, 0.5, -0.6)
    blossom(x + 20, 48, 5.2, 31, ROSE)


def torii():
    x = 291
    for s in (-1, 1):
        rect(x + s * 13, 36, 5.2, 34, "E2442F", 12, 2, 6, -s * 0.05)
        rect(x + s * 13.8, 50.5, 7.4, 4.6, "3F2430", 13, 1.4, 8)
    rect(x, 28, 37, 4.2, "E2442F", 14, 1.3, 6)
    rect(x, 22.7, 5.4, 7.6, WINE, 17, 0.9, 3)
    rect(x, 22.7, 3.4, 5.6, GILT, 18.5, 0.5, 2)
    # 笠木两端起翘。
    arc([(x - 25, 13), (x - 13, 16), (x, 16.7), (x + 13, 16), (x + 25, 13)], 2.7, "E2442F", 15)
    arc([(x - 27, 9), (x - 13, 12.4), (x, 13.2), (x + 13, 12.4), (x + 27, 9)], 2.2, "3F2430", 16)
    # 注连绳与纸垂。
    arc([(x - 12, 30), (x, 34.5), (x + 12, 30)], 1.3, GILT, 19)
    for dx, dy in [(-6.5, 35), (0, 37), (6.5, 35)]:
        rect(x + dx - 0.6, dy, 2.5, 3.2, "FFFFFF", 20, 0.3, 1)
        rect(x + dx + 0.7, dy + 2.9, 2.5, 3.2, "FFFFFF", 20.5, 0.3, 1)


def panda():
    x = 195
    fur, dark, cocoa = "D9602B", "6B2C27", "3A1C28"
    # 环纹尾巴沿一条上卷的弧线密排，中段最粗，尾尖收成深色。
    n = 27
    for i in range(n):
        t = i / (n - 1)
        a = pi * (0.62 - 1.02 * t)
        r = 5.6 + 4.6 * sin(pi * min(1, 0.16 + t * 0.78)) ** 0.8
        tone = dark if t > 0.88 else ("F6B673" if int(t * 9) % 2 else fur)
        ova(224 + 14.5 * cos(a), 31 + 17 * sin(a), r, r, tone, 18 + t * 3, r * 0.8)
    ova(x + 9, 46, 22, 12, dark, 19, 11)
    for i in (-1, 1):
        ova(x + 19.5 * i, 17, 8.8, 9.4, CREAM, 26, 5, i * 0.45)
        ova(x + 19 * i, 18.2, 5.7, 6.6, dark, 29.5, 3.2, i * 0.45)
    ova(x, 33, 27.5, 19.6, fur, 29, 15)
    for i in (-1, 1):
        # 白眉、脸颊与泪纹是小熊猫的识别点。
        ova(x + 11 * i, 24.2, 5.4, 3.2, CREAM, 40.2, 2.2, i * 0.35)
        ova(x + 18.4 * i, 38, 8.2, 6.7, CREAM, 35.6, 5.4, -i * 0.5)
        ova(x + 13.6 * i, 40.5, 2.5, 6, "A83C24", 40.4, 2, -i * 0.42)
    ova(x, 41, 10.8, 7.7, CREAM, 38.5, 7)
    for i in (-1, 1):
        ex = x + 10.4 * i
        ova(ex, 32.6, 2.7, 3.5, cocoa, 43, 2.3)
        ova(ex - 0.75, 31.3, 0.92, 1.05, "FFFFFF", 45.1, 0.6)
        ova(ex + 0.7, 33.9, 0.45, 0.45, "FFD6A0", 45.1, 0.35)
        ova(x + 19 * i, 38.6, 3.5, 2, "FF8F8C", 41, 1.2)
        arc([(x, 40.6), (x + 2.1 * i, 42.6), (x + 4.3 * i, 41.2)], 0.68, cocoa, 46)
    ova(x, 38.4, 2.9, 1.95, cocoa, 45.8, 1.4)
    ova(x - 0.7, 37.8, 0.75, 0.42, "E9B7A9", 47.1, 0.3)
    # 祭典头巾，结打在左耳前。
    arc([(x - 21.5, 21), (x - 11, 16.4), (x, 15), (x + 11, 16.4), (x + 21.5, 21)], 2.9, "FFFFFF", 39)
    for t in (-0.72, -0.36, 0, 0.36, 0.72):
        dot(x + 22 * t, 15 + 7.5 * t * t, 1.25, "3B6FB6", 42.1, 1)
    for a, dx in [(-0.8, -4.2), (0.55, 3.4)]:
        ova(x - 21 + dx, 17.4 - abs(dx) * 0.3, 2.8, 5.8, "FFFFFF", 41, 2.1, a)
    ova(x - 20.6, 20.6, 2.6, 2.6, "3B6FB6", 43, 2)
    for i in (-1, 1):
        ova(x + i * 18, 53.6, 8.6, 7.5, dark, 41, 7)
        for j in (-1, 0, 1):
            ova(x + i * 18 + 3.8 * j, 56.6, 2.7, 3.5, "8A3D31", 45.6, 2.8)


def garland():
    # 花绳两端都从画外垂入，灯笼避开左上控件区和鸟居。
    for start, end, hang in [(44, 126, 111), (314, 352, 334)]:

        def at(t, start=start, end=end):
            return start + (end - start) * t, -4 + 13 * sin(pi * t)

        arc([at(t / 8) for t in range(9)], 0.62, GILT, 1)
        for t in (0.2, 0.35, 0.5, 0.65):
            ova(*at(t), 1.4, 1.4, GILT, 2)
        lantern(hang, 25, 8, 9, at((hang - start) / (end - start))[1])
    sparkle(160, 38, 2.6, 10)
    sparkle(256, 24, 3, 10)
    sparkle(80, 11, 2.4)


def build():
    rails(
        (WINE, "F48C93", "D23A42", "A8283A", "F59AAE", "FFD875", "E9606A", "BE2C3A"),
        clasp,
    )
    dusk()
    garland()
    beam()
    branches()
    torii()
    dango()
    panda()
