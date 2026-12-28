"""同一画布上的正交摄影棚。画布坐标从左上角向下，深度正向朝镜头。"""

import json
from math import cos, pi, sin, tau
from pathlib import Path

import bpy as b
from mathutils import Vector

SPEC = json.loads(Path(__file__).with_name("frame.json").read_bytes())
W, H, D = SPEC["width"], SPEC["height"], SPEC["density"]
sc = b.context.scene
sc.render.engine = "CYCLES"
sc.cycles.samples = 9
sc.cycles.max_bounces = 3
sc.cycles.use_denoising = True
sc.render.film_transparent = True
sc.render.resolution_percentage = 100
sc.render.image_settings.file_format = "PNG"
sc.render.image_settings.color_mode = "RGBA"
sc.world = b.data.worlds.new("sky")
sc.world.use_nodes = True
world = sc.world.node_tree.nodes.get("Background")
world.inputs[0].default_value = (0.71, 0.84, 1, 1)
world.inputs[1].default_value = 0.73
M = {}


def rgb(s):
    return tuple(
        ((int(s[i : i + 2], 16) / 255 + 0.055) / 1.055) ** 2.4 for i in (0, 2, 4)
    ) + (1,)


def mat(c):
    if type(c) != str:
        return c
    if c in M:
        return M[c]
    m = b.data.materials.new(c)
    m.use_nodes = True
    p = m.node_tree.nodes.get("Principled BSDF")
    p.inputs["Base Color"].default_value = rgb(c)
    p.inputs["Roughness"].default_value = 0.34
    if c in ["122539", "153C54", "17405A", "16283D", "253258"]:
        p.inputs["Metallic"].default_value = 0.27
        p.inputs["Roughness"].default_value = 0.15
    elif c in ["FFD161", "E2ECF0", "AACCE4"]:
        p.inputs["Metallic"].default_value = 0.55
    elif c in ["FFF7BC", "9AFDFF"]:
        p.inputs["Emission Color"].default_value = rgb(c)
        p.inputs["Emission Strength"].default_value = 1.75
    elif c in ["23273C", "232B3D"]:
        p.inputs["Roughness"].default_value = 0.65
    else:
        p.inputs["Coat Weight"].default_value = 0.15
    M[c] = m
    return m


cache = {}


def obj(mesh, xyz, c, par, rot=(0, 0, 0)):
    o = b.data.objects.new("part", mesh)
    sc.collection.objects.link(o)
    o.parent = par
    o.location = xyz
    o.rotation_euler = rot
    if not mesh.materials:
        mesh.materials.append(mat(c))
    o.material_slots[0].link = "OBJECT"
    o.material_slots[0].material = mat(c)
    return o


def box(par, xyz, s, c, d=0.05, rot=(0, 0, 0)):
    k = (*s, d)
    if k not in cache:
        x, y, z = [v / 2 for v in s]
        vs = [(i * x, j * y, k * z) for k in (-1, 1) for j in (-1, 1) for i in (-1, 1)]
        me = b.data.meshes.new("soft")
        me.from_pydata(
            vs,
            [],
            [
                (0, 2, 3, 1),
                (4, 5, 7, 6),
                (0, 1, 5, 4),
                (1, 3, 7, 5),
                (2, 6, 7, 3),
                (0, 4, 6, 2),
            ],
        )
        if d > 0:
            t = b.data.objects.new("t", me)
            sc.collection.objects.link(t)
            for f in me.polygons:
                f.use_smooth = True
            m = t.modifiers.new("bevel", "BEVEL")
            m.width = min(min(s) * 0.495, d)
            m.segments = 6 if d > 0.06 else 3
            m = t.modifiers.new("normal", "WEIGHTED_NORMAL")
            m.keep_sharp = True
            dg = b.context.evaluated_depsgraph_get()
            me = b.data.meshes.new_from_object(t.evaluated_get(dg))
            b.data.objects.remove(t, do_unlink=True)
        cache[k] = me
    return obj(cache[k], xyz, c, par, rot)


def cyl(par, xyz, r, h, c, axis=2, bev=0.02):
    k = ("c", r, h, bev)
    if k not in cache:
        b.ops.mesh.primitive_cylinder_add(vertices=40, radius=r, depth=h)
        t = b.context.object
        for f in t.data.polygons:
            f.use_smooth = True
        m = t.modifiers.new("b", "BEVEL")
        m.width = min(h * 0.45, bev)
        m.segments = 4
        t.modifiers.new("n", "WEIGHTED_NORMAL")
        cache[k] = b.data.meshes.new_from_object(
            t.evaluated_get(b.context.evaluated_depsgraph_get())
        )
        b.data.objects.remove(t, do_unlink=True)
    return obj(cache[k], xyz, c, par, [(0, pi / 2, 0), (pi / 2, 0, 0), (0, 0, 0)][axis])


def ball(par, pos, size, c):
    if "ball" not in cache:
        b.ops.mesh.primitive_uv_sphere_add(segments=28, ring_count=16)
        t = b.context.object
        for f in t.data.polygons:
            f.use_smooth = True
        cache["ball"] = t.data
        b.data.objects.remove(t, do_unlink=True)
    o = obj(cache["ball"], pos, c, par)
    o.scale = size
    return o


def lamp(pos, pow, size, col):
    light = b.data.lights.new("soft", "AREA")
    light.energy = pow
    light.color = col
    light.shape = "DISK"
    light.size = size
    o = b.data.objects.new("s", light)
    sc.collection.objects.link(o)
    o.location = pos
    o.rotation_euler = (-Vector(pos)).to_track_quat("-Z", "Y").to_euler()


def camera(aim, vec, width, w, h):
    cam = b.data.cameras.new("ortho")
    cam.type = "ORTHO"
    cam.ortho_scale = width * max(1, h / w)
    o = b.data.objects.new("camera", cam)
    sc.collection.objects.link(o)
    sc.camera = o
    o.location = Vector(aim) + Vector(vec).normalized() * 26
    o.rotation_euler = (-Vector(vec)).to_track_quat("-Z", "Y").to_euler()
    sc.render.resolution_x = w
    sc.render.resolution_y = h
    return o


def pos(x, y, d=0):
    return ((x - W / 2) / 50, -d / 50, (H / 2 - y) / 50)


def rect(x, y, w, h, c, d=0, r=3, th=9, tilt=0):
    return box(None, pos(x, y, d), (w / 50, th / 50, h / 50), c, r / 50, (0, tilt, 0))


def ova(x, y, rx, ry, c, d=0, rad=None, ang=0):
    o = ball(None, pos(x, y, d), (rx / 50, (rad or min(rx, ry)) / 50, ry / 50), c)
    o.rotation_euler.y = ang
    return o


def dot(x, y, r, c, d=0, dep=3):
    return cyl(None, pos(x, y, d), r / 50, dep / 50, c, 1, min(r * 0.33, 0.7) / 50)


def arc(points, r, c, depth):
    cu = b.data.curves.new("wire", "CURVE")
    cu.dimensions = "3D"
    cu.bevel_depth = r / 50
    cu.bevel_resolution = 4
    cu.resolution_u = 16
    sp = cu.splines.new("BEZIER")
    sp.bezier_points.add(len(points) - 1)
    for (x, y), pt in zip(points, sp.bezier_points):
        pt.co = pos(x, y, depth)
        pt.handle_left_type = "AUTO"
        pt.handle_right_type = "AUTO"
    o = b.data.objects.new("stripe", cu)
    sc.collection.objects.link(o)
    cu.materials.append(mat(c))
    for x, y in points[:: len(points) - 1]:
        ova(x, y, r, r, c, depth)


def start():
    lamp((-4, -6, 10), 1100, 5, (1, 0.94, 0.83))
    lamp((5, -4, 3), 470, 5, (0.81, 0.95, 1))
    lamp((4, 2, 7), 680, 3, (1, 0.85, 0.62))
    sc.view_settings.view_transform = "Khronos PBR Neutral"
    sc.view_settings.look = "None"
    sc.view_settings.exposure = -0.98
    camera((0, 0, 0), (0, -1, 0), W / 50, W * D, H * D)


gold = "FFB51B"
cream = "FFF2C5"
white = "FFFEEC"
pink = "FD8062"
ink = "402430"
jade = "0FA883"
teal = "086761"


def star(x, y, r, d, c=gold):
    for j in range(5):
        a = pi * 0.4 * j
        ova(
            x + sin(a) * r * 0.37,
            y - cos(a) * r * 0.37,
            0.31 * r,
            0.62 * r,
            c,
            d,
            0.25 * r,
            a,
        )
    ova(x, y, r * 0.52, r * 0.52, c, d + 0.055 * r)


def vessel(name, x, depth, profile):
    """旋出器身。每一圈的颜色用于它与下一圈之间的釉面。"""
    mesh = b.data.meshes.new(name)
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
    sc.collection.objects.link(b.data.objects.new(name, mesh))


def sparkle(x, y, r, z=0):
    for a in (0, pi / 2):
        ova(x, y, 0.23 * r, r, "FFF7BC", z, 0.44, a)
    ova(x, y, r * 0.4, r * 0.4, "FFF7BC", z + 0.4)


# 直柱外沿、内沿、纵向高光和两枚固定扣由各款共用。主题只在上下固定区域加挂饰。
def rails(palette, ornament):
    a, b, h, col, sky, edge, outer, inner = palette
    rect(195, 21, 404, 78, sky, -13, 4)
    for i in [-1, 1]:
        x = 195 + i * 184
        rect(x, 238, 25, 448, a, -5, 10, 22)
        rect(x + i * 2, 239, 21, 439, h, 0, 9, 18)
        rect(x - i * 6, 250, 7, 408, col, 1, 3)
        rect(x - i * 7.8, 249, 4, 404, edge, 5, 2)
        rect(x + i * 5, 244, 15, 413, outer, 5, 6, 14)
        rect(x + i * 5, 245, 9, 399, inner, 9, 4)
        for y in (73, 436):
            rect(x, y, 23, 12, a, 6, 4)
            rect(x, y - 2, 21, 5, b, 9, 2)
            dot(x, y, 2.4, gold, 13)
        ornament(x, i)
    rect(195, 49, 408, 24, a, -2, 7, 14)
    rect(195, 55, 390, 11, col, 1, 4)
    rect(195, 58, 361, 6, h, 3, 3)
