"""雪松站。积雪、木屋和站长留在顶饰，雪花扣留在固定底饰。"""

from math import cos, radians, sin

from studio import dot, gold, ova, rails, rect, star


def oval(name, x, y, z, rx, ry, rz, paint, angle=0):
    ova(x, y, rx, ry, paint, z, rz, -radians(angle)).name = name


def box(name, x, y, z, w, h, t, paint, r, angle=0):
    rect(x, y, w, h, paint, z, r, t, -radians(angle)).name = name


def pine(x, y, z, scale, snow):
    for i, (rise, size) in enumerate([(5, 12), (15, 9), (23, 6.5)]):
        cy, r = y - rise * scale, size * scale
        oval("Fir", x, cy + r * 0.23, z + i, r, 0.68 * r, 0.79 * r, "167286")
        oval("Powder", x, cy - r * 0.28, z + i + 1, 1.04 * r, 0.59 * r, 0.7 * r, snow)
        oval("Snow tip", x, cy - r * 0.66, z + i + 0.4, 0.74 * r, r, 0.69 * r, snow)


def cabin(x, snow, gold):
    box("Cedar", x, 46, 3, 29, 22, 10, "B45634", 2)
    box("Chimney", x + 9, 26, 2, 6, 15, 5, "8A4C49", 1)
    box("Chimney cap", x + 9, 18, 3, 8, 4, 7, snow, 1.8)
    for i in range(3):
        oval("Steam", x + 10 + i * 3, 12 - i * 4, 0, 2 + i, 1.7, 1.8, "CFEDFF")
    for s in (-1, 1):
        box("Roof", x + 9 * s, 33, 8, 26, 6, 15, "773747", 2.3, -s * 33)
        box("Snow", x + 9 * s, 29, 9, 26, 7, 17, snow, 3, -s * 33)
        box("Window rim", x + s * 6, 45, 9, 9, 10, 3, gold, 1.3)
        box("Window", x + s * 6, 45, 10, 7, 8, 2, "FFF7BC", 0.85)
        box("Mullion", x + s * 6, 45, 11, 0.9, 9, 1, "9D4D32", 0.35)
        box("Bar", x + s * 6, 45, 11, 8, 0.9, 1, "9D4D32", 0.35)


def bear(x):
    fur, red = "FFF2D8", "E83248"
    dark = "412334"
    for s in (-1, 1):
        oval("Ear", x + 19 * s, 18, 13, 8, 8.3, 5.8, fur)
        oval("Velvet", x + 19 * s, 18, 17, 5.2, 5.6, 3, "F2958F")
    oval("Chest", x, 45, 16, 22, 13, 10, fur)
    oval("Scarf", x, 46.2, 22, 24, 9.4, 10, red)
    box("Tassel", x + 10, 52.5, 32, 8, 16, 4, red, 1.9, -12)
    box("Trim", x + 9, 57, 34, 7.8, 2.3, 1.5, "FFC550", 0.7, -12)
    oval("Head", x, 30.4, 22, 27, 20, 16, fur)
    oval("Muzzle", x, 39, 35, 8.7, 6.2, 3, "FFE7C5")
    oval("Nose", x, 36.7, 38, 3.8, 2.4, 1.9, dark)
    for s in (-1, 1):
        oval("Eye", x + 10.2 * s, 31, 35.7, 2.32, 2.85, 1.7, dark)
        oval("Catchlight", x + 10.2 * s - 0.5, 30, 37.13, 0.73, 0.73, 0.45, "FFFFFF")
        oval("Blush", x + 16 * s, 36.4, 33.5, 3.8, 2, 1.3, "FF9C8D", -s * 12)
        oval("Smile", x + 1.85 * s, 40.8, 38.4, 2.45, 0.65, 0.64, dark, s * 14)
        oval("Paw", x + 18 * s, 55.2, 31, 9.0, 7.2, 7.4, fur, s * 9)
        for i in (-1, 0, 1):
            oval("Toe", x + 18 * s + i * 3.7, 57.8, 36.6, 2.55, 3.4, 3, fur)
    oval("Cap", x - 4, 13, 23, 16, 8.6, 11, "2C879C", 9)
    oval("Knit", x - 4, 17, 30, 17, 4.4, 5, "50B6C6", 9)
    oval("Pom", x - 10, 6, 26, 5.2, 5.2, 5.2, fur)


snow = "EEF9FF"


def ornament(x, side):
    y = 449
    dot(x, y, 10, "214E84", 12)
    dot(x, y, 9, gold, 14)
    dot(x, y, 7.6, "2484BC", 16)
    for angle in (0, 60, 120):
        box("Ice", x, y, 18, 1.3, 12, 1.1, snow, 0.5, angle)
        a = radians(angle)
        for sign in (-1, 1):
            ova(x + sign * sin(a) * 5, y + sign * cos(a) * 5, 1.3, 1.3, snow, 18)
    star(x, 89, 5, 16, snow)
    for cy in (98, 104):
        ova(x + side * 3, cy, 1.6, 1.6, snow, 14)


def build():
    rails(
        (
            "295988",
            "80D8F4",
            "9DDAFF",
            "416EAD",
            "28569C",
            "DAF4FF",
            "98DEEF",
            "73B7E1",
        ),
        ornament,
    )
    ova(129, 21, 10, 10, "FFE595", 0, 5)
    for x, y in [
        (22, 11),
        (73, 6),
        (114, 26),
        (151, 18),
        (230, 13),
        (309, 22),
        (367, 11),
    ]:
        ova(x, y, 1.4, 1.4, snow, 0)
    for x, y in [(54, 18), (103, 11), (169, 8), (246, 12), (330, 9)]:
        star(x, y, 3.4, 1, "FFE079")
    for i, x in enumerate(range(0, 421, 46)):
        ova(x, 46, 41, 13 + 3 * (i % 2), "629ACB", -1, 4)
    for x, scale in [
        (9, 1.4),
        (32, 0.79),
        (92, 0.62),
        (151, 0.87),
        (230, 0.67),
        (300, 0.82),
        (355, 0.68),
        (381, 1.4),
    ]:
        pine(x, 55, 6, scale, snow)
    for x in (10, 380):
        for dx, dy, paint in [(-5, 39, gold), (3, 26, gold), (7, 44, "F35334")]:
            ova(x + dx, dy, 2.4, 2.4, paint, 20)
    cabin(264, snow, gold)
    rect(195, 56, 399, 12, snow, 12, 5, 16)
    for i, x in enumerate([1, 17, 49, 87, 131, 153, 227, 252, 297, 338, 370, 389]):
        r = 12 if i in (0, 1, 10, 11) else (8.5 if i % 2 else 6.8)
        ova(x, 55, 16 if r == 12 else 22, r, snow, 16, 7, radians(4 * (i % 3 - 1)))
    bear(195)
