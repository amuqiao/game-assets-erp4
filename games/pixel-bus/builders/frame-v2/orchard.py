from math import cos, pi, sin

from studio import arc, cream, dot, gold, ink, ova, pink, rails, rect, star, teal, white


def leaf(x, y, a, size=1, c="42A954", d=12):
    ova(x, y, 5 * size, 10 * size, c, d, 3.4 * size, a)
    dx, dy = -sin(a) * size, cos(a) * size
    arc(
        [(x - dx * 4, y - dy * 4), (x + dx * 7, y + dy * 7)],
        0.54 * size,
        "B2DC57",
        d + 3.24 * size,
    )


def flower(x, y, r, d):
    for j in range(5):
        a = j * pi * 0.4
        ova(
            x + cos(a) * r * 0.65,
            y + sin(a) * r * 0.65,
            r * 0.48,
            r * 0.36,
            white,
            d,
            r * 0.29,
            a,
        )
    ova(x, y, r * 0.465, r * 0.465, gold, d + r * 0.25)


def orange(x, y, r, d):
    ova(x, y, r, r, "FF8005", d)
    leaf(x + 0.48 * r, y - 0.77 * r, 1.24, r / 14, "609F21", d + 0.61 * r)
    ova(
        x - 0.47 * r,
        y - 0.42 * r,
        0.14 * r,
        0.22 * r,
        "FFDB71",
        d + r * 0.73,
        r * 0.095,
        0.57,
    )


def ornament(x, i):
    for j in range(3):
        leaf(
            x + i * (4 - j * 5),
            450 - j * 2,
            i * (j * 0.68 - 0.76),
            0.73,
            "77BA36" if j % 2 else "098359",
            13 + j,
        )
    flower(x + i * 2, 454, 5.3, 19)


def build():
    rails(
        (
            "469885",
            "B4E4B9",
            "FBD99F",
            "D09658",
            "BEEED4",
            "FFF6D6",
            "FFDE99",
            "FFD38B",
        ),
        ornament,
    )
    rect(195, 19, 412, 75, "B2E8D9", -3, 12, 24)
    rect(195, 51, 389, 13, "FFE6B4", 1, 6, 14)
    for side in [1, -1]:
        for u, v, r in [
            (0, 30, 31),
            (35, 39, 34),
            (73, 37, 28),
            (113, 48, 28),
            (141, 38, 17),
        ]:
            ova(195 + (195 - u) * side, v, r, r * 0.78, "77C6A2", 6, 7)
        for j in range(7):
            ova(
                195 + (195 - j * 23) * side, 46, 20, 14 + sin(j * 5) * 4, "CEEDC6", 9, 7
            )
        for j in [-1, 0, 1]:
            ova(
                195 + side * (65 + j * 10),
                16 + abs(j) * 3,
                10,
                9 - 3 * abs(j),
                white,
                12,
                4,
            )
        rect(195 + side * 185, 220, 6, 87, "F1BF82", 9, 3, 7)
        for y in [92, 350]:
            dot(195 + side * 185, y, 2.5, "FFEFCC", 11)
        for i, (u, v, ang) in enumerate(
            [(7, 39, 1.14), (19, 20, -0.78), (5, 10, -0.45), (38, 8, 1.33)]
        ):
            x = 195 + (195 - u) * side
            leaf(
                x,
                v,
                side * ang,
                1.7,
                ["40B856", "1C9559", "339A3C", "80C138"][i % 4],
                14,
            )
        for u, v, r in [(12, 26, 12), (47, 5, 7)]:
            orange(195 + (195 - u) * side, v, r, 22)
        for u, v, r in [(27, 8, 8), (15, 49, 6)]:
            flower(195 + (195 - u) * side, v, r, 25)
    # 猫站长
    arc([(220, 42), (238, 33), (239, 15), (256, 13)], 6.6, "FA7814", 20)
    arc([(247, 10), (253, 10), (256, 13)], 6.56, cream, 20)
    ova(211, 38, 27, 16, "F88A11", 21, 14)
    for i in [-1, 1]:
        ova(191 + 18 * i, 21, 7.2, 12.6, "F37B17", 29, 6, i * 0.31)
        ova(191 + 18 * i, 20, 4.7, 8.7, "FE896A", 32, 4, i * 0.31)
    ova(191, 33, 26.6, 19.8, "FF951E", 31, 15)
    ova(191, 39.8, 21.4, 12.2, cream, 38, 10)
    for i in [-1, 1]:
        x = 191 + i * 10.9
        ova(x, 32, 2.28, 3.3, ink, 45.2, 2)
        ova(x - 0.65, 30.65, 0.75, 0.8, white, 47)
        ova(191 + 16 * i, 37, 3.3, 1.82, pink, 44.25, 1.2)
        arc([(191, 39), (191 + 2 * i, 41), (191 + 4.1 * i, 39.5)], 0.73, ink, 48.4)
        ova(191 + 18 * i, 52.8, 8.1, 7.7, "FFDA94", 41, 7.1)
        for j in [-1, 0, 1]:
            ova(191 + 18 * i + 3.8 * j, 55.5, 2.85, 3.7, cream, 45, 3)
    ova(191, 37.5, 2.63, 1.75, "7B3927", 48.7)
    ova(189.2, 13.1, 15.2, 8.6, teal, 43, 6, 0.08)
    rect(189.4, 17.6, 25.5, 6, "0DA17E", 46, 2.6, 6, 0.085)
    rect(189.4, 19.4, 24.5, 1.8, gold, 49, 0.8, 2, 0.085)
    ova(189, 21.5, 14, 2.5, "08574E", 50, 4, 0.085)
    dot(189, 13.5, 4.2, gold, 51)
    star(189, 13, 3, 53, white)
