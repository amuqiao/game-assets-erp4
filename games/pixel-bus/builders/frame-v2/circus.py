"""星梦马戏。小狮子团长在紫绒大幕前开场，爆米花与旋转木马分列两侧。"""

from math import cos, pi, sin, tau

from studio import arc, dot, ova, rails, rect, sparkle, star, vessel

GILT = "FFD161"
HONEY = "F9AD26"
RUBY = "E0314F"
WINE = "8E1C46"
CREAM = "FFF4DC"
GLOW = "FFF7BC"
VIOLET = "5B35A8"
NIGHT = "33206E"
COCOA = "3B1D2B"


def gem(x, y, r, z):
    dot(x, y, r, "8C521A", z)
    dot(x, y, r * 0.93, GILT, z + 1.6)
    ova(x, y, r * 0.72, r * 0.72, RUBY, z + 3, r * 0.43)
    ova(x - r * 0.23, y - r * 0.26, r * 0.19, r * 0.13, "FFD3DC", z + 3 + r * 0.4, 0.5, 0.7)


def clasp(x, side):
    rect(x - side * 6.7, 253, 1.25, 364, GILT, 14, 0.59, 1.4)
    for y in (75, 431):
        rect(x, y, 21, 3.6, GILT, 15, 1.6, 4)
        gem(x, y, 4.9, 17)
    # 底饰是一枚星章，周圈点灯。
    dot(x, 448, 9.6, NIGHT, 16)
    dot(x, 448, 9, GILT, 17.5)
    dot(x, 448, 7.7, RUBY, 19)
    for j in range(10):
        a = j * tau / 10
        ova(x + 8.3 * sin(a), 448 - 8.3 * cos(a), 0.85, 0.85, GLOW, 20)
    star(x, 448.3, 6, 22, GILT)


def drapes():
    """两角的丝绒幕。竖褶从顶端垂下，在金绳处收拢，再散成下摆。"""
    for sign in (-1, 1):

        def at(u, sign=sign):
            return 195 + sign * (195 - u)

        folds = 7
        for i in range(folds):
            t = i / (folds - 1)
            top, waist, hem = 1 + 52 * t, 1 + 15 * t, -1 + 29 * t
            tone = RUBY if i % 2 == 0 else "B72350"
            z = 9 + (i % 2 == 0) * 2 - t * 2
            arc(
                [
                    (at(top), -6),
                    (at(top * 0.8 + waist * 0.2), 13 - 5 * t),
                    (at(waist + 6 * t), 29 - 2 * t),
                    (at(waist), 39),
                ],
                4.4,
                tone,
                z,
            )
            arc([(at(waist), 39), (at((waist + hem) / 2), 47), (at(hem), 57)], 4, tone, z)
        arc([(at(-3), 38), (at(8), 41.5), (at(20), 37)], 2.3, GILT, 18)
        arc([(at(-3), 41.5), (at(8), 45), (at(20), 40.5)], 1.6, HONEY, 18)
        ova(at(20), 39, 3.6, 3.6, GILT, 20)
        for k in (-1, 0, 1):
            arc([(at(20), 42), (at(20 + 1.7 * k), 51)], 1, HONEY, 20)
        ova(at(20), 43, 2.5, 1.7, GILT, 22)
        # 幕顶短幔与流苏。
        for j in range(4):
            u = 6 + 15 * j
            ova(at(u), -1, 8.4, 9.5 - j, WINE, 17, 5)
            arc(
                [(at(u - 7.6), 0), (at(u), 9.6 - j), (at(u + 7.6), 0)],
                0.9,
                GILT,
                20.5,
            )


def night():
    for x, y, r in [
        (72, 30, 1.2),
        (86, 13, 1.5),
        (105, 39, 1.3),
        (118, 8, 1.2),
        (161, 6, 1.4),
        (232, 9, 1.3),
        (262, 34, 1.2),
        (331, 11, 1.4),
        (322, 41, 1.1),
        (75, 45, 1),
    ]:
        ova(x, y, r, r, "D9C6FF", -3)
    for x, y, r in [(98, 24, 3.6), (257, 7, 3.3), (336, 30, 3.7)]:
        star(x, y, r, 0, "FFDF67")
    sparkle(112, 25, 3)
    sparkle(80, 34, 2.7)
    sparkle(322, 21, 2.9)


def awning():
    # 半圆檐片红白相间，檐口一排暖灯。
    n = 21
    step = 342 / n
    for i in range(n):
        x = 24 + step * (i + 0.5)
        ova(x, 58, step * 0.52, 8.3, CREAM if i % 2 else RUBY, 7, 4.4)
    rect(195, 54.2, 352, 8, VIOLET, 10, 3.2, 10)
    rect(195, 50.4, 352, 2.2, GILT, 13, 1, 5)
    rect(195, 58, 352, 1.7, GILT, 14, 0.8, 4)
    for i in range(n + 1):
        ova(24 + step * i, 54.2, 1.6, 1.6, GLOW, 15.5)


def popcorn():
    x = 140
    # 上宽下窄的纸桶由竖条拼成，前排条纹顺着弧面后退。
    n = 7
    for i in range(n):
        t = (i - 3) / 3
        a = t * 1.25
        cx = sin(a)
        rect(
            x + 14 * cx,
            42,
            6.2 * cos(a * 0.75) + 0.8,
            27,
            RUBY if i % 2 == 0 else CREAM,
            14 + 9 * cos(a),
            1.1,
            4,
            0.13 * cx,
        )
    rect(x, 42, 24, 25, CREAM, 14, 2, 8)
    ova(x, 55, 13.5, 2, WINE, 19, 8)
    dot(x, 42.5, 7.2, HONEY, 26)
    dot(x, 42.5, 6.2, VIOLET, 27.2)
    star(x, 42.8, 4.7, 29.4, GILT)
    for dx, y, r in [
        (-13, 28, 5),
        (-5, 27, 5.6),
        (4, 28, 5.4),
        (12.5, 27.5, 5),
        (-9, 21, 5.2),
        (0, 19.5, 5.7),
        (9, 21, 5),
        (-3.5, 13.5, 4.5),
        (5, 14, 4.2),
    ]:
        for k in range(4):
            a = k * tau / 4 + dx * 0.7
            ova(
                x + dx + r * 0.42 * cos(a),
                y + r * 0.42 * sin(a),
                r * 0.58,
                r * 0.55,
                "FFF0BF" if k % 2 else "FFFBEA",
                22 + (28 - y) * -0.1 + k * 0.5,
                r * 0.5,
            )
        ova(x + dx, y, r * 0.27, r * 0.24, HONEY, 26, 1)
    # 跳起的两颗。
    for px, py, r in [(121, 14, 3), (160, 11, 2.7)]:
        for k in range(3):
            a = k * tau / 3 + px
            ova(px + r * 0.5 * cos(a), py + r * 0.5 * sin(a), r * 0.62, r * 0.6, "FFF3CC", 16 + k)


def carousel():
    x = 291
    vessel(
        "转台",
        x,
        12,
        [
            (55, 0, WINE),
            (55, 26, WINE),
            (52, 27, GILT),
            (50.5, 27, VIOLET),
            (47.5, 25, GILT),
            (46.6, 24, CREAM),
            (46.5, 0, CREAM),
        ],
    )
    rect(x, 33, 5, 28, HONEY, 6, 2, 5)
    for s in (-1, 1):
        rect(x + s * 21, 33, 1.9, 28, GILT, 18, 0.9, 1.9)
    # 顶棚的竖瓣沿锥面收向塔尖。
    n = 9
    for i in range(n):
        a = (i - 4) / 4 * 1.32
        arc(
            [
                (x + 25.5 * sin(a), 20),
                (x + 16.5 * sin(a), 13.4),
                (x + 6.5 * sin(a), 8.6),
                (x + 1.2 * sin(a), 5),
            ],
            2.9,
            CREAM if i % 2 else RUBY,
            13 + 15 * cos(a),
        )
        ova(
            x + 25.8 * sin(a),
            22,
            3.6 * cos(a * 0.72) + 0.5,
            3.7,
            GILT if i % 2 else VIOLET,
            15 + 17 * cos(a),
            2,
        )
    ova(x, 4.6, 2.8, 2.8, GILT, 30)
    # 小木马。
    white, mane = "FFF9F0", "FF7FA3"
    z = 36
    rect(x + 1, 35, 1.7, 27, GILT, z - 5, 0.8, 1.7)
    ova(x + 1, 37, 9.6, 5.3, white, z, 4.6, 0.08)
    arc([(x - 6, 35), (x - 9.5, 30), (x - 10.5, 27.5)], 3.2, white, z)
    ova(x - 13, 28.3, 5, 2.9, white, z + 1, 2.6, -0.45)
    ova(x - 9, 24, 1.1, 2.3, white, z + 1, 1, 0.15)
    ova(x - 12.4, 27.4, 0.72, 0.9, COCOA, z + 3.5, 0.5)
    for dx, y, r in [(-7.5, 25.5, 2.2), (-5.8, 28.8, 2.5), (-4.4, 32, 2.4)]:
        ova(x + dx, y, r, r * 1.1, mane, z + 2)
    arc([(x + 10, 35), (x + 14.5, 36), (x + 15, 42)], 1.8, mane, z)
    for pts in [
        [(x - 5, 40), (x - 9.5, 42), (x - 8.6, 45.5)],
        [(x - 3, 40), (x - 4.4, 44), (x - 2, 46)],
        [(x + 6, 40), (x + 8, 43.5), (x + 6, 46)],
        [(x + 8.5, 39), (x + 12, 42), (x + 12.8, 45)],
    ]:
        arc(pts, 1.5, white, z)
        ova(*pts[-1], 1.8, 1.2, HONEY, z + 0.5)
    ova(x + 1, 33.4, 4.7, 2.5, RUBY, z + 2, 3.6)
    ova(x + 1, 36.4, 3.6, 3, VIOLET, z + 4, 1.6)
    ova(x + 1, 36.4, 1.2, 1.2, GILT, z + 5.4, 0.8)


def balloons():
    # 三根线在檐口的小礼盒上打结。
    knot = (247, 43.5)
    for x, y, r, c, z in [
        (240, 20, 7.6, "35B7D8", 9),
        (254, 25, 7, "FF7FA3", 12),
        (247, 9, 7, HONEY, 7),
    ]:
        arc([(x, y + r), ((x + knot[0]) / 2, (y + r + knot[1]) / 2), knot], 0.45, CREAM, 8)
        ova(x, y, r * 0.88, r, c, z)
        ova(x, y + r * 1.05, 1.3, 1, c, z)
        ova(x - r * 0.33, y - r * 0.42, r * 0.15, r * 0.24, "FFFFFF", z + r * 0.75, 0.5, 0.5)
    rect(247, 48.5, 11, 8, "35B7D8", 17, 1.4, 8)
    rect(247, 48.5, 2.4, 8.3, GILT, 18, 0.7, 8)
    for i in (-1, 1):
        ova(247 + 2.5 * i, 43.6, 2.7, 1.6, GILT, 18, 1.3, i * 0.45)


def lion():
    x = 195
    fur, mane, deep = "FFC44D", "E8752A", "C4511F"
    ova(x, 49, 21, 11, fur, 17, 9)
    # 双层鬃毛，外层深、内层亮，瓣尖错开。
    for count, rad, size, c, z in [(15, 21, 8.6, deep, 21), (13, 17.6, 8.6, mane, 25)]:
        for j in range(count):
            a = (j + 0.5) * tau / count
            ova(
                x + rad * 1.14 * sin(a),
                32.5 - rad * 0.92 * cos(a),
                size * 0.62,
                size,
                c,
                z,
                5,
                a,
            )
    for i in (-1, 1):
        ova(x + 18 * i, 18.5, 6.3, 6.6, fur, 31, 4)
        ova(x + 18 * i, 19.2, 3.7, 4.1, "FF9A7E", 34, 2)
    ova(x, 33, 22, 17.6, fur, 31, 14)
    for i in (-1, 1):
        ova(x + 4.4 * i, 40, 6.3, 5.1, CREAM, 42, 4)
    ova(x, 44, 4.6, 3.2, CREAM, 40.5, 3.6)
    for i in (-1, 1):
        ex = x + 9.7 * i
        ova(ex, 31.6, 2.6, 3.5, COCOA, 43.6, 2.2)
        ova(ex - 0.72, 30.3, 0.92, 1.05, "FFFFFF", 45.6, 0.6)
        ova(ex + 0.66, 32.9, 0.44, 0.44, "FFE396", 45.6, 0.35)
        arc([(ex - 2.3, 25.8), (ex, 24.7), (ex + 2.3, 25.8)], 0.72, deep, 43)
        ova(x + 15.4 * i, 37.8, 3.5, 2, "FF8E72", 41, 1.2)
        arc([(x, 39.4), (x + 2.2 * i, 41.5), (x + 4.6 * i, 40.2)], 0.68, COCOA, 46.6)
        for k in (0, 1):
            ova(x + (5.4 + 2 * k) * i, 38.5 + 1.3 * k, 0.42, 0.42, "C98A4B", 46)
    ova(x, 36.9, 3.1, 2, "8A3328", 46, 1.4)
    ova(x - 0.7, 36.3, 0.8, 0.42, "FFC9B0", 47.3, 0.3)
    # 团长礼帽偏向一侧，帽带别着金星。
    lean = 0.16
    ova(x + 5, 16.8, 15, 3.1, VIOLET, 40, 9, lean)
    ova(x + 5, 16.1, 13.4, 2.1, GILT, 40.4, 8.7, lean)
    rect(x + 6.4, 9.6, 17.6, 14, VIOLET, 40, 3, 13, lean)
    rect(x + 5.7, 13.4, 18, 4, RUBY, 41, 1.2, 14, lean)
    star(x + 5.7, 12.9, 4, 50, GILT)
    # 领结与搭在檐口的前爪。
    for i in (-1, 1):
        ova(x + 6.3 * i, 52.3, 6.4, 4.5, RUBY, 41, 3.4, -i * 0.28)
        ova(x + 5 * i, 52.3, 3, 1, WINE, 44, 0.8, -i * 0.2)
    ova(x, 52.3, 2.8, 3, GILT, 44, 2)
    for i in (-1, 1):
        ova(x + i * 20, 53.8, 8.6, 7.4, fur, 41, 7)
        for j in (-1, 0, 1):
            ova(x + i * 20 + 3.8 * j, 56.8, 2.8, 3.5, "FFD98A", 45.6, 2.8)


def build():
    rails(
        ("2B1A5E", "A88BEB", "6A42BE", "4A2C92", NIGHT, "FFD875", "8A66DA", "56339F"),
        clasp,
    )
    night()
    drapes()
    awning()
    balloons()
    popcorn()
    carousel()
    lion()
