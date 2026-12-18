"""橘园站场景，从工作目录的车辆 GLB 输出透明场景。"""

import importlib
import math
import random
import sys
from math import cos, pi, sin
from math import radians as rad
from pathlib import Path

import bmesh
import bpy as b
from mathutils import Vector

source = Path(__file__).resolve().parent
argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
if len(argv) != 1:
    raise ValueError("Expected one work directory after --")
work = Path(argv[0]).expanduser().resolve()
if not work.is_dir():
    raise FileNotFoundError(work)
model = work / "model.glb"
if not model.is_file():
    raise FileNotFoundError(model)
sys.path.insert(0, str(source))
sys.dont_write_bytecode = True
coach = importlib.import_module("coach")

random.seed(2026)
r = random.uniform
pick = random.choice
b.ops.wm.read_factory_settings(use_empty=True)
s = b.context.scene
s.render.engine = "CYCLES"
s.cycles.device = "CPU"
s.cycles.samples = 15
# Debian arm64 的 Blender 未启用 OpenImageDenoise。
s.cycles.use_denoising = False
s.cycles.max_bounces = 4
s.cycles.diffuse_bounces = 2
s.cycles.transparent_max_bounces = 4
s.render.film_transparent = True
s.render.resolution_x = 1170
s.render.resolution_y = 2532
s.render.resolution_percentage = 100
s.view_settings.view_transform = "AgX"
s.view_settings.look = "AgX - Medium High Contrast"
s.view_settings.exposure = 0.08
s.world = b.data.worlds.new("skylight")
s.world.use_nodes = True
bg = s.world.node_tree.nodes["Background"]
bg.inputs[0].default_value = (0.58, 0.79, 1.0, 1.0)
bg.inputs[1].default_value = 0.72
b.ops.import_scene.gltf(filepath=str(model), import_pack_images=True)
bus = b.data.objects.get("Coach_Visual")
if bus is None or bus.parent is not None:
    raise ValueError("Model must contain the Coach_Visual root")
coach.restore_materials(bus)
bus.location = (0.21, -2.25, -0.017)
# 车头朝左前方，翻转局部横向以保留面向镜头的车门侧。
# glTF 导入的根默认为四元数，直接写 rotation_euler 会被忽略。
bus.rotation_mode = "XYZ"
bus.rotation_euler = (0, 0, rad(-141))
bus.scale = (1.125, -1.125, 1.125)
mats = {}


def mat(hexcol, rough=0.47, metal=0.0):
    if type(hexcol) != str:
        return hexcol
    key = (hexcol, rough, metal)
    if key in mats:
        return mats[key]
    m = b.data.materials.new(hexcol)
    m.use_nodes = True
    p = m.node_tree.nodes.get("Principled BSDF")
    p.inputs["Base Color"].default_value = [
        (int(hexcol[i : i + 2], 16) / 255) ** 2.2 for i in (0, 2, 4)
    ] + [1.0]
    p.inputs["Roughness"].default_value = rough
    p.inputs["Metallic"].default_value = metal
    mats[key] = m
    return m


def planeimage(file, w, h, xyz, parent):
    me = b.data.meshes.new("art")
    me.from_pydata(
        [(-w / 2, 0, -h / 2), (w / 2, 0, -h / 2), (w / 2, 0, h / 2), (-w / 2, 0, h / 2)],
        [],
        [(0, 1, 2, 3)],
    )
    uv = me.uv_layers.new()
    for loop, co in zip(uv.data, [(0, 0), (1, 0), (1, 1), (0, 1)]):
        loop.uv = co
    o = b.data.objects.new("art", me)
    s.collection.objects.link(o)
    o.parent = parent
    o.location = xyz
    m = b.data.materials.new("ink")
    m.use_nodes = True
    t = m.node_tree
    p = t.nodes["Principled BSDF"]
    tex = t.nodes.new("ShaderNodeTexImage")
    tex.image = b.data.images.load(file)
    tex.interpolation = "Closest" if "art-" in file else "Linear"
    t.links.new(tex.outputs[0], p.inputs["Base Color"])
    p.inputs["Roughness"].default_value = 0.63
    t.links.new(tex.outputs[0], p.inputs["Emission Color"])
    p.inputs["Emission Strength"].default_value = 0.25
    o.data.materials.append(m)


def group(xyz, angle=0):
    o = b.data.objects.new("group", None)
    s.collection.objects.link(o)
    o.location = xyz
    o.rotation_euler.z = rad(angle)
    return o


def put(o, xyz, col, par, rot):
    o.location = xyz
    o.parent = par
    o.rotation_euler = tuple(map(rad, rot))
    o.data.materials.append(mat(col))
    return o


def block(xyz, dim, col, bev=0, par=None, rot=(0, 0, 0)):
    x, y, z = [a * 0.5 for a in dim]
    me = b.data.meshes.new("block")
    me.from_pydata(
        [
            (-x, -y, -z),
            (x, -y, -z),
            (x, y, -z),
            (-x, y, -z),
            (-x, -y, z),
            (x, -y, z),
            (x, y, z),
            (-x, y, z),
        ],
        [],
        [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)],
    )
    o = b.data.objects.new("block", me)
    s.collection.objects.link(o)
    if bev:
        mod = o.modifiers.new("bevel", "BEVEL")
        mod.width = bev
        mod.segments = 5
        mod.harden_normals = True
        o.modifiers.new("normals", "WEIGHTED_NORMAL")
    return put(o, xyz, col, par, rot)


balls = {}


def egg(xyz, dim, col, par=None, rot=(0, 0, 0), detail=2):
    col = mat(col)
    if (detail, col.name) not in balls:
        mesh = b.data.meshes.new("orb")
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=detail, radius=1.0)
        bm.to_mesh(mesh)
        bm.free()
        for p in mesh.polygons:
            p.use_smooth = True
        mesh.materials.append(col)
        balls[(detail, col.name)] = mesh
    mesh = balls[(detail, col.name)]
    o = b.data.objects.new("orb", mesh)
    s.collection.objects.link(o)
    o.parent = par
    o.location = xyz
    o.rotation_euler = tuple(map(rad, rot))
    o.scale = dim
    return o


def rod(a, c, ra, col, par=None, rb=None):
    d = Vector(c) - Vector(a)
    me = b.data.meshes.new("pole")
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm, cap_ends=True, segments=20, radius1=ra, radius2=rb if rb else ra, depth=d.length
    )
    bm.to_mesh(me)
    bm.free()
    o = b.data.objects.new("pole", me)
    s.collection.objects.link(o)
    put(o, (Vector(c) + Vector(a)) * 0.5, col, par, (0, 0, 0))
    o.rotation_euler = d.to_track_quat("Z", "Y").to_euler()
    return o


def light(xyz, power, size, col, sun=False):
    d = b.data.lights.new("sun", "SUN" if sun else "AREA")
    o = b.data.objects.new("sun", d)
    s.collection.objects.link(o)
    o.location = xyz
    o.rotation_euler = (Vector((0, 0, 3)) - Vector(xyz)).to_track_quat("-Z", "Y").to_euler()
    d.color = col
    d.energy = power
    if sun:
        d.angle = 0.095
    else:
        d.shape = "DISK"
        d.size = size


light((-6, -4, 13), 3.65, 1, (1.0, 0.85, 0.64), True)
light((-5, -6, 10), 490, 6, (1, 0.86, 0.72))
light((3, 4, 11), 1420, 4, (1, 0.89, 0.61))
cam = b.data.cameras.new("camera")
o = b.data.objects.new("camera", cam)
s.collection.objects.link(o)
s.camera = o
o.location = (0, -24, 3.18 + 24 * math.tan(rad(19)))
o.rotation_euler = (rad(71), 0, 0)
cam.dof.use_dof = True
cam.dof.focus_distance = 24.35
cam.dof.aperture_fstop = 5.6
cam.type = "ORTHO"
cam.ortho_scale = 15.8
cam.clip_end = 120


# 在路面和台砖加入细微的粗糙度变化。
def grain(col, density, strength):
    m = mat(col)
    t = m.node_tree
    p = t.nodes["Principled BSDF"]
    tex = t.nodes.new("ShaderNodeTexNoise")
    tex.inputs["Scale"].default_value = density
    tex.inputs["Detail"].default_value = 3.0
    bump = t.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = strength
    bump.inputs["Distance"].default_value = 0.015
    t.links.new(tex.outputs["Fac"], bump.inputs["Height"])
    t.links.new(bump.outputs["Normal"], p.inputs["Normal"])
    return m


for shade in ["f4cc97", "f3c590", "f8d399", "f9d6a4"]:
    grain(shade, 62, 0.26)
grain("63788c", 480, 0.43)
# 站台随斜向道路转动，站牌独立偏转。
road = group((0, -0.28, 0), -9)
block((0, -7, -0.2), (32, 16, 0.38), "63788c", 0.05, road)
block((0, 3.6, -0.3), (28, 8, 0.84), "c59a70", 0.04, road)
for i in range(-6, 7):
    block((1.4 * i, -0.42, 0.065), (1.388, 0.30, 0.25), "ffe2a3" if i % 2 else "faf0d8", 0.034, road)
    for j in range(4):
        block(
            (1.4 * i + 0.70 * (j % 2), 0.10 + 0.78 * j, 0.132),
            (1.395, 0.77, 0.11),
            pick(["f4cc97", "f3c590", "f8d399", "f9d6a4"]),
            0.022,
            road,
        )
for i in range(-6, 7):
    block((i * 1.95, -4.72, 0.0), (1.14, 0.115, 0.014), "f8e9bb", 0.006, road)
block((0, -0.75, 0.0), (20, 0.06, 0.015), "f8d772", 0, road)
# 远山和果园
block((0, 8, -0.37), (25, 11, 1), "9abc48", 0.1)
for i in range(18):
    x = r(-8, 8)
    egg(
        (x, r(9, 12), 0.04),
        (r(1.6, 3.5), 2, r(1.1, 2.85)),
        pick(["97c873", "74b990", "76b181", "68a78c"]),
        detail=3,
    )
for i in range(48):
    x = r(-7, 7)
    egg(
        (x, r(5.4, 8), 0.32),
        (r(0.45, 1.2), 0.85, r(0.55, 1.45)),
        pick(["609548", "90b840", "8ab435", "93b857", "428566"]),
    )
for i in range(-6, 7):
    x = i * 0.95
    block((x, 3.15, 0.81), (0.17, 0.17, 1.44), "fff1c9", 0.04)
    block((x, 3.15, 1.55), (0.23, 0.23, 0.12), "fff2d8", 0.04)
for z in [0.78, 1.28]:
    block((0, 3.17, z), (16, 0.095, 0.13), "ffecc6", 0.018)
# 珐琅铭牌与贴画框
teal = mat("0a4a52", 0.29, 0.31)
trim = mat("e9ae52", 0.28, 0.61)
dark = mat("153744", 0.39, 0.32)
ivory = "fff2ce"
sign = group((-0.30, 0.65, -0.28), 12)
for x in [-1.46, 1.46]:
    block((x, 0, 1.77), (0.27, 0.28, 3.35), teal, 0.066, sign)
    block((x, 0, 0.38), (0.52, 0.58, 0.45), dark, 0.075, sign)
    for z in [0.59, 2.52]:
        block((x, 0, z), (0.35, 0.36, 0.115), trim, 0.03, sign)
block((0, 0, 5.14), (4.14, 0.39, 5.49), dark, 0.18, sign)
block((0, -0.078, 5.14), (4.08, 0.37, 5.43), teal, 0.168, sign)
block((0, -0.19, 5.14), (3.92, 0.20, 5.27), trim, 0.09, sign)
block((0, -0.231, 5.14), (3.84, 0.172, 5.19), ivory, 0.08, sign)
block((0, -0.28, 5.14), (3.57, 0.094, 4.87), dark, 0.037, sign)
planeimage(str(source / "art-2.png"), 3.49, 4.775, (0, -0.329, 5.14), sign)
for x in [-1.84, 1.84]:
    for z in [2.65, 7.63]:
        egg((x, -0.332, z), (0.044, 0.027, 0.044), trim, sign)
for x in [-0.81, 0.81]:
    block((x, 0, 7.95), (0.14, 0.14, 0.53), trim, 0.025, sign)
block((0, -0.095, 8.095), (2.95, 0.33, 0.94), dark, 0.158, sign)
block((0, -0.16, 8.12), (2.91, 0.28, 0.88), trim, 0.129, sign)
block((0, -0.204, 8.12), (2.82, 0.239, 0.805), teal, 0.11, sign)
planeimage(str(source / "plaque.png"), 2.55, 0.68, (0, -0.326, 8.12), sign)
for x in [-1.29, 1.29]:
    egg((x, -0.33, 8.12), (0.055, 0.04, 0.055), trim, sign)


# 铭牌上的橘子是站点标志，车身与站牌不共享皮肤。
def citrus(x, y, z, a, parent=None):
    egg((x, y, z), (a, a, 0.96 * a), pick(["ff8305", "ff9606", "ffad09"]), parent, detail=3)
    rod((x, y, z + 0.86 * a), (x + 0.1 * a, y, z + 1.18 * a), a * 0.067, "835521", parent)
    for k in [-1, 1]:
        egg(
            (x + k * 0.45 * a, y, z + 1.12 * a),
            (0.59 * a, 0.28 * a, 0.10 * a),
            pick(["68a32f", "409349"]),
            parent,
            (30, -k * 26, 0),
        )


citrus(-1.26, -0.38, 8.36, 0.258, sign)
citrus(-1.59, -0.32, 8.16, 0.16, sign)
# 每片叶子由两片弧面相接，中间留下叶脉和反光。
leaf_mesh = {}


def leaf(x, y, z, size, tilt, shade, roll):
    if shade not in leaf_mesh:
        me = b.data.meshes.new("Leaf")
        me.from_pydata(
            [
                (0, 0, 0),
                (-0.22, 0, 0.25),
                (-0.29, 0.04, 0.53),
                (-0.19, 0.1, 0.78),
                (0, 0.22, 1),
                (0.19, 0.1, 0.78),
                (0.29, 0.04, 0.53),
                (0.22, 0, 0.25),
                (0, -0.09, 0.26),
                (0, -0.06, 0.55),
                (0, 0.03, 0.78),
            ],
            [],
            [
                (0, 8, 1),
                (8, 9, 2, 1),
                (9, 10, 3, 2),
                (10, 4, 3),
                (0, 7, 8),
                (7, 6, 9, 8),
                (6, 5, 10, 9),
                (5, 4, 10),
            ],
        )
        me.materials.append(mat(shade, 0.54))
        for f in me.polygons:
            f.use_smooth = True
        leaf_mesh[shade] = me
    obj = b.data.objects.new("Leaf", leaf_mesh[shade])
    s.collection.objects.link(obj)
    obj.location = (x, y, z)
    obj.scale = (size, size, size)
    obj.rotation_euler = (rad(roll), rad(tilt), rad(r(-31, 31)))


def blossom(x, y, z, a, petal):
    for j in range(5):
        angle = j * 2 * pi / 5
        egg(
            (x + a * cos(angle), y + a * 0.6 * sin(angle), z + a * 0.73 * sin(angle)),
            (a * 0.75, a * 0.63, a * 0.75),
            petal,
        )
    egg((x, y - a * 0.34, z + a * 0.34), (a * 0.67,) * 3, "ffb111")


def tree(side):
    x = side * 3.48
    rod((x, 2.8, 0), (x - 0.32 * side, 2.64, 3.10), 0.28, "774124", rb=0.175)
    for j in range(6):
        sx = x + r(-0.6, 0.64)
        sy = r(1.9, 3.1)
        sz = 4.45 + j * 0.45
        rod((x - 0.23 * side, 2.7, 2.35), (sx, sy, sz), 0.13, "82452b", rb=0.078)
    for j in range(15):
        sx = side * r(3.45, 4.39)
        sy = r(1.0, 2.7)
        sz = r(4.55, 7.86)
        radius = r(0.65, 1.00)
        egg(
            (sx, sy, sz),
            (radius, radius * 0.86, radius * 0.85),
            pick(["498d39", "27835b", "418641", "297249"]),
            detail=3,
        )
        for k in range(47):
            a = r(0, 2 * pi)
            e = r(-1.48, 1.5)
            dx, dy, dz = cos(a) * cos(e), sin(a) * cos(e), sin(e)
            lx, ly, lz = sx + radius * 0.94 * dx, sy + radius * 0.86 * dy, sz + radius * 0.84 * dz
            leaf(
                lx,
                ly,
                lz,
                r(0.28, 0.61),
                r(65, 175) * (1 if dx >= 0 else -1),
                pick(["5b9920", "558d2a", "90bf32", "38823d", "619d21", "2e894a", "9fbe3a"]),
                r(-35, 40),
            )
            if k % 16 == 0:
                citrus(lx, ly - 0.11, lz - 0.12, r(0.17, 0.255))


for side in [-1, 1]:
    tree(side)
    for j in range(68):
        x = side * r(2.2, 4.4)
        y = r(0.58, 2.2)
        z = r(0.12, 0.8) + 0.33 * (abs(x) - 2.2)
        egg((x, y, z - 0.22), (0.36, 0.45, 0.45), pick(["629b25", "82ac25", "39873d", "82b736"]))
        for _ in range(7):
            leaf(
                x,
                y - 0.26,
                z,
                r(0.2, 0.51),
                r(-78, 78),
                pick(["579631", "87c332", "a1c83a", "629223"]),
                r(-32, 46),
            )
        if j % 4 == 0:
            blossom(x, y - 0.34, z + 0.24, 0.07, pick(["fffbed", "ffb62c", "fff5af"]))
# 路缘与近景
for i in range(-6, 7):
    block((i * 1.46, -8.4, 0.025), (1.445, 0.43, 0.22), "f6dbab", 0.03, road)
block((0, -13.38, 0.0), (24, 9.62, 0.25), "89b338", 0.03, road)
# 旧皮箱
for z, col, x, scale in [(0.42, "ae5733", -2.56, 1), (0.82, "e8a432", -2.48, 0.82)]:
    g = group((x, 0.0, z), -9 if scale == 1 else 4)
    block((0, 0, 0), (1.02 * scale, 0.63, 0.4 * scale), col, 0.07, g)
    for u in [-0.29, 0.29]:
        block((u * scale, 0, 0), (0.09, 0.65, 0.42 * scale), "6b412a", 0.026, g)
    block((0, -0.36, 0), (0.26, 0.09, 0.067), "62371b", 0.025, g)
for i in range(310):
    x = r(-4.4, 4.4)
    y = r(-13.7, -9.00)
    if abs(x) < 1.82 and y > -11.3:
        continue
    z = 0.145 + r(0, 0.075)
    for j in range(4):
        leaf(
            x,
            y,
            z,
            r(0.22, 0.72),
            r(-80, 80),
            pick(["62a121", "73b721", "8db92a", "49862b"]),
            r(-45, 45),
        )
    if i % 4 == 0:
        blossom(
            x,
            y - 0.10,
            z + r(0.3, 0.46),
            r(0.045, 0.098),
            pick(["fff8d1", "ffaf18", "fff8de", "fff8de"]),
        )
for i in range(27):
    x = r(-4, 4)
    y = r(-5.6, -1)
    if abs(x) > 2.6 or y < -4.65:
        egg(
            (x, y, 0.017),
            (0.085, 0.036, 0.009),
            pick(["b99741", "d99b31", "d6b061", "a8b62e"]),
            rot=(0, 0, r(-90, 90)),
        )
s.render.image_settings.file_format = "PNG"
s.render.image_settings.color_mode = "RGBA"
s.render.filepath = str(work / "station.png")
b.ops.render.render(write_still=True)
