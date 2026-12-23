from math import sin

from studio import arc, dot, ova, rails, rect, star, white


def ornament(x, i):
    for y in [110, 374]:
        dot(x, y, 9.3, "1F698F", 12)
        dot(x, y, 8.2, "FFCC55", 14)
        dot(x, y, 6.3, "0C598D", 15)
        ova(x, y, 5.2, 5.2, "25BEE8", 15, 2.9)
        ova(x - 2, y - 2, 1.6, 1.25, white, 18)
        for j in range(3):
            ova(
                x + sin(j * 3.8) * 4,
                y + 16 + j * 9,
                2 + j * 0.56,
                2 + j * 0.56,
                "ABF6FF",
                14,
            )
    for j in range(3):
        arc(
            [
                (x, 453),
                (x + i * (j - 1) * 4, 447),
                (x + i * (j - 1) * 7, 442 - j * 2),
            ],
            2.3,
            "FF7A5F" if j != 1 else "FFAE6C",
            14 + j,
        )
    star(x - 1, 454, 7, 18)


def build():
    rails(
        (
            "1D5798",
            "5BD8EA",
            "90CCF2",
            "416EAD",
            "315C9E",
            "CFF7FF",
            "85C1E2",
            "78B4DA",
        ),
        ornament,
    )
    for j in range(22):
        x = 5 + 18 * j
        if j % 2:
            star(x, 9 + 7 * sin(j * 9.7), 3 + j % 3, 7, "FFDF67")
        else:
            ova(x, 9 + 7 * sin(j * 9.7), 2, 2, "ACE8FF", 5)
        ova(x, 51, 14, 7 + 4 * sin(j * 3.7), "368ADC", 5, 6)
        ova(x - 5, 54, 16, 5 + 3 * sin(j * 3.7), "6DE4EF", 9, 5)
    for side in [-1, 1]:
        x = 195 + side * 177
        for j in [-1, 0, 1]:
            ova(x + 8 * j, 37 + 2 * j, 11, 12 - 3 * j, "B3F2FF", 10)
        star(x - 4, 21, 10.4, 18)
        for j in (0, 1, 2):
            ova(
                195 + side * (58 + j * 11),
                33 + 9 * sin(j * 4),
                2.6 + j,
                2.6 + j,
                "AAF7FF",
                11,
            )
    # 鲸
    arc([(209, 38), (218, 33), (228, 30), (239, 19)], 8, "3183DD", 16)
    for i in [-1, 1]:
        ova(241 + 8 * i, 15, 12, 5.8, "36AEF2", 18, 5, -i * 0.51)
    ova(192, 32, 34, 23, "1380DC", 23, 17)
    ova(190, 40.7, 30, 15.8, "FFF7E2", 28, 12)
    ova(191, 30, 31.7, 14, "278CDF", 30, 12)
    for i in [-1, 1]:
        ova(190 + 17 * i, 31, 2.5, 3.5, "132D55", 41, 2)
        ova(189.5 + 17 * i, 29.7, 0.83, 1, white, 42.9)
        ova(190 + 20 * i, 37, 4, 1.7, "FB948E", 39, 1)
        ova(190 + 25 * i, 48, 11.7, 5.5, "48B1FA", 36, 5, i * 0.75)
    arc([(185, 43), (190, 45), (195, 43)], 0.9, "243458", 41)
    for j in range(3):
        ova(171 + 5 * j, 22 - 2 * j, 1.6, 1.8, "91D8FF", 39, 1)
    for x in [143, 265]:
        for j in (0, 1, 2):
            ova(x + (j - 1) * 9, 50 + (j % 2) * -7, 11, 8, "ECFDFF", 16 + j, 6)
    star(146, 33, 8.6, 23)
    for x in [114, 282]:
        rect(x, 32, 13, 33, white, 12, 3)
        for j in range(2):
            rect(x, 26 + j * 13, 13.2, 6.3, "F7533D", 15, 1.6)
        rect(x, 14, 14, 12, "FFCB35", 13, 2)
        rect(x, 20, 18, 3, "193E6C", 17, 1)
        ova(x, 8, 10, 4.8, "F7533D", 14)
        rect(x, 14, 8, 6, "FFF7BC", 18, 2)
