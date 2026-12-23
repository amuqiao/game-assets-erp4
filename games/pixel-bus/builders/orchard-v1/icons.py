"""六枚首页道具图标，输出透明 PNG，顺序为商店、旅程、签到、纪念品、奖杯、设置。"""

import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
if len(argv) != 1:
    raise ValueError("Expected one output PNG path after --")
output = Path(argv[0]).expanduser().resolve()
if not output.parent.is_dir():
    raise FileNotFoundError(output.parent)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = 40
# Debian arm64 的 Blender 未启用 OpenImageDenoise。
scene.cycles.use_denoising = False
scene.cycles.max_bounces = 5
scene.render.resolution_x = 1200
scene.render.resolution_y = 800
scene.render.resolution_percentage = 100
scene.render.film_transparent = True
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGBA"
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"
scene.view_settings.exposure = 0.35
world = bpy.data.worlds.new("Sky")
world.use_nodes = True
world.node_tree.nodes["Background"].inputs[0].default_value = (0.77, 0.87, 1, 1)
world.node_tree.nodes["Background"].inputs[1].default_value = 0.8
scene.world = world


def material(name, color, rough=0.3, metal=0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    node = mat.node_tree.nodes["Principled BSDF"]
    node.inputs["Base Color"].default_value = (*color, 1)
    node.inputs["Roughness"].default_value = rough
    node.inputs["Metallic"].default_value = metal
    return mat


coral = material("Coral_paint", (0.82, 0.075, 0.027), 0.29, 0.1)
red = material("Pin_enamel", (0.9, 0.025, 0.012), 0.22, 0.15)
cream = material("Warm_porcelain", (0.98, 0.87, 0.62), 0.29)
paper = material("Printed_paper", (0.96, 0.91, 0.73), 0.59)
ivory = material("Ivory_paint", (0.98, 0.95, 0.8), 0.31)
gold = material("Golden_brass", (0.92, 0.49, 0.045), 0.22, 0.72)
shine = material("Gold_face", (1, 0.72, 0.15), 0.25, 0.46)
chrome = material("Satin_metal", (0.77, 0.85, 0.88), 0.26, 0.74)
teal = material("Teal_enamel", (0.018, 0.21, 0.21), 0.26, 0.25)
green = material("Green_check", (0.018, 0.41, 0.15), 0.26, 0.12)
mint = material("Map_green", (0.14, 0.52, 0.32), 0.45)
wheat = material("Map_sand", (0.97, 0.65, 0.22), 0.52)
map_pale = material("Map_fold", (0.93, 0.86, 0.58), 0.54)
leather = material("Caramel_leather", (0.48, 0.21, 0.055), 0.47)
strap = material("Dark_leather", (0.19, 0.058, 0.014), 0.46)
brown = material("Dark_plinth", (0.086, 0.035, 0.017), 0.31)
glass = material("Blue_glass", (0.1, 0.54, 0.7), 0.17, 0.27)
glint = material("Sky_glint", (0.64, 0.89, 0.96), 0.23, 0.11)


def group(x, z):
    root = bpy.data.objects.new("Icon", None)
    scene.collection.objects.link(root)
    root.location = (x, 0, z)
    root.rotation_euler = (math.radians(11), 0, math.radians(-9))
    return root


def attach(obj, name, mat, root):
    obj.name = name
    obj.parent = root
    obj.data.materials.append(mat)
    return obj


def cube(name, xyz, dims, mat, root, bevel=0.06):
    bpy.ops.mesh.primitive_cube_add(size=1, location=xyz)
    obj = bpy.context.object
    obj.dimensions = dims
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel:
        mod = obj.modifiers.new("Rounded_edge", "BEVEL")
        mod.width = bevel
        mod.segments = 4
        obj.modifiers.new("Weighted_normals", "WEIGHTED_NORMAL")
    for face in obj.data.polygons:
        face.use_smooth = True
    return attach(obj, name, mat, root)


def face(name, points, y, depth, mat, root, bevel=0.025):
    n = len(points)
    verts = [(x, y + d, z) for d in (-depth / 2, depth / 2) for x, z in points]
    faces = [tuple(reversed(range(n))), tuple(range(n, 2 * n))]
    faces += [(i, (i + 1) % n, (i + 1) % n + n, i + n) for i in range(n)]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    if bevel:
        mod = obj.modifiers.new("Rounded_edges", "BEVEL")
        mod.width = bevel
        mod.segments = 3
        obj.modifiers.new("Weighted_normals", "WEIGHTED_NORMAL")
    return attach(obj, name, mat, root)


def rounded(name, x, y, z, w, h, depth, mat, root, radius=0.09):
    points = []
    for cx, cz, first in [
        (w / 2 - radius, h / 2 - radius, 0),
        (w / 2 - radius, -h / 2 + radius, 90),
        (-w / 2 + radius, -h / 2 + radius, 180),
        (-w / 2 + radius, h / 2 - radius, 270),
    ]:
        for j in range(9):
            a = math.radians(first + j * 90 / 8)
            points.append((x + cx + math.sin(a) * radius, z + cz + math.cos(a) * radius))
    return face(name, points, y, depth, mat, root, min(0.025, depth * 0.28))


def sphere(name, xyz, dims, mat, root):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, location=xyz)
    obj = bpy.context.object
    obj.scale = dims
    for p in obj.data.polygons:
        p.use_smooth = True
    return attach(obj, name, mat, root)


def tube(name, a, b, radius, mat, root):
    a, b = Vector(a), Vector(b)
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=32, radius=radius, depth=(b - a).length, location=(a + b) / 2
    )
    obj = bpy.context.object
    obj.rotation_euler = (b - a).to_track_quat("Z", "Y").to_euler()
    mod = obj.modifiers.new("Rim", "BEVEL")
    mod.width = 0.018
    mod.segments = 3
    for p in obj.data.polygons:
        p.use_smooth = True
    return attach(obj, name, mat, root)


def ring(name, xyz, radius, thickness, mat, root):
    bpy.ops.mesh.primitive_torus_add(
        major_segments=64,
        minor_segments=16,
        location=xyz,
        major_radius=radius,
        minor_radius=thickness,
        rotation=(math.pi / 2, 0, 0),
    )
    obj = bpy.context.object
    for p in obj.data.polygons:
        p.use_smooth = True
    return attach(obj, name, mat, root)


def star(name, x, y, z, size, mat, root):
    points = [
        (
            x + math.sin(j * math.pi / 5) * (size if j % 2 == 0 else size * 0.46),
            z + math.cos(j * math.pi / 5) * (size if j % 2 == 0 else size * 0.46),
        )
        for j in range(10)
    ]
    return face(name, points, y, 0.07, mat, root, 0.018)


# 商店的条纹遮篷与玻璃窗。
root = group(-3.5, 1.75)
cube("Shop_wall", (0, 0, -0.24), (2.05, 0.72, 1.85), cream, root, 0.12)
cube("Shop_base", (0, -0.03, -1.16), (2.28, 0.86, 0.16), coral, root, 0.06)
rounded("Window_frame", -0.47, -0.404, -0.25, 1.01, 1.02, 0.12, teal, root)
rounded("Window_glass", -0.47, -0.486, -0.25, 0.87, 0.88, 0.05, glass, root, 0.055)
face(
    "Window_cloud",
    [(-0.83, 0.06), (-0.1, -0.18), (-0.1, -0.36), (-0.83, -0.12)],
    -0.52,
    0.015,
    glint,
    root,
    0.0,
)
cube("Window_mullion", (-0.47, -0.54, -0.25), (0.045, 0.035, 0.86), ivory, root, 0.008)
rounded("Shop_door", 0.62, -0.416, -0.42, 0.68, 1.40, 0.12, teal, root, 0.07)
rounded("Door_glass", 0.62, -0.49, -0.21, 0.49, 0.86, 0.025, glass, root, 0.045)
sphere("Door_knob", (0.4, -0.54, -0.56), (0.047, 0.033, 0.047), gold, root)
rounded("Shop_fascia", 0, -0.15, 0.79, 2.03, 0.38, 0.61, coral, root, 0.10)
for j in range(7):
    x = -1.15 + j * 2.30 / 7
    mat = coral if j % 2 == 0 else ivory
    verts = [
        (x, -0.46, 0.78),
        (x + 2.30 / 7, -0.46, 0.78),
        (x + 2.30 / 7, -1.00, 0.34),
        (x, -1.00, 0.34),
    ]
    mesh = bpy.data.meshes.new("Awning")
    mesh.from_pydata(verts, [], [(0, 1, 2, 3)])
    obj = bpy.data.objects.new("Canvas_stripe", mesh)
    scene.collection.objects.link(obj)
    attach(obj, "Canvas_stripe", mat, root)
    solid = obj.modifiers.new("Canvas_thickness", "SOLIDIFY")
    solid.thickness = 0.04
    rounded(
        "Awning_scallop",
        x + 2.30 / 14,
        -1.0,
        0.24,
        2.30 / 7,
        0.31,
        0.07,
        mat,
        root,
        0.12,
    )

# 折叠地图与定位针。
root = group(0, 1.75)
for j, mat in enumerate((wheat, map_pale, wheat)):
    x = -1.16 + j * 0.775
    zd = (-0.1, 0.07, -0.1)[j]
    points = [
        (x, -1.03 + zd),
        (x + 0.775, -1.03 - zd),
        (x + 0.775, 1.02 - zd),
        (x, 1.02 + zd),
    ]
    face("Map_fold", points, -0.06 + abs(j - 1) * 0.13, 0.13, mat, root, 0.04)
    face(
        "Green_ground",
        [
            (x + 0.025, -0.84 + zd),
            (x + 0.75, -0.84 - zd),
            (x + 0.75, -0.21 - zd),
            (x + 0.35, 0.03),
            (x + 0.025, -0.16 + zd),
        ],
        -0.16 + abs(j - 1) * 0.13,
        0.015,
        mint,
        root,
        0.006,
    )
for a, b in [
    ((-0.96, -0.27, -0.47), (-0.62, -0.27, -0.21)),
    ((-0.52, -0.27, -0.24), (-0.15, -0.27, -0.49)),
    ((-0.02, -0.27, -0.48), (0.20, -0.27, -0.15)),
    ((0.31, -0.27, -0.10), (0.84, -0.27, 0.04)),
]:
    tube("Map_path", a, b, 0.045, ivory, root)
face("Map_pin", [(0.18, 0.38), (0.58, -0.28), (0.98, 0.38)], -0.48, 0.21, red, root, 0.07)
sphere("Pin_head", (0.58, -0.48, 0.61), (0.55, 0.16, 0.55), red, root)
sphere("Pin_hole", (0.58, -0.658, 0.65), (0.205, 0.027, 0.205), cream, root)

# 厚纸日历与双环装订。
root = group(3.5, 1.75)
rounded("Calendar_back", 0, 0.03, -0.05, 2.12, 2.18, 0.35, teal, root, 0.14)
for j in range(3):
    rounded(
        "Calendar_pages",
        0,
        -0.16 - j * 0.045,
        -0.08 + j * 0.025,
        2.0,
        2.06,
        0.10,
        paper,
        root,
        0.12,
    )
rounded("Calendar_header", 0, -0.31, 0.65, 2.03, 0.65, 0.15, coral, root, 0.12)
for x in (-0.58, 0.58):
    ring("Binding_hole", (x, -0.405, 0.84), 0.12, 0.04, brown, root)
    # 环扣绕过纸张顶沿。
    bpy.ops.mesh.primitive_torus_add(
        major_segments=48,
        minor_segments=12,
        location=(x, -0.08, 0.99),
        major_radius=0.21,
        minor_radius=0.055,
        rotation=(0, math.pi / 2, 0),
    )
    attach(bpy.context.object, "Binding_ring", gold, root)
face(
    "Calendar_check",
    [
        (-0.60, -0.12),
        (-0.42, 0.04),
        (-0.10, -0.28),
        (0.55, 0.37),
        (0.73, 0.20),
        (-0.10, -0.67),
    ],
    -0.431,
    0.10,
    green,
    root,
    0.038,
)

# 皮箱与印刷风景贴纸。
root = group(-3.5, -1.75)
rounded("Luggage_handle", 0, 0, 1.02, 0.76, 0.46, 0.27, strap, root, 0.13)
rounded("Handle_opening", 0, -0.16, 1.04, 0.48, 0.23, 0.10, cream, root, 0.07)
cube("Luggage_body", (0, 0, -0.12), (2.37, 0.81, 1.86), leather, root, 0.19)
rounded("Case_lid", 0, -0.452, -0.07, 2.18, 1.61, 0.09, leather, root, 0.15)
for x in (-0.69, 0.69):
    rounded("Leather_strap", x, -0.53, -0.09, 0.20, 1.72, 0.07, strap, root, 0.04)
    rounded("Brass_buckle", x, -0.59, -0.08, 0.30, 0.30, 0.08, gold, root, 0.04)
    rounded("Buckle_open", x, -0.64, -0.08, 0.16, 0.15, 0.025, strap, root, 0.02)
for x in (-1.015, 1.015):
    for z in (-0.79, 0.64):
        sphere("Brass_corner", (x, -0.47, z), (0.14, 0.055, 0.14), gold, root)
card = rounded("Postcard_sticker", -0.02, -0.55, -0.31, 0.66, 0.53, 0.025, ivory, root, 0.018)
face(
    "Sticker_sky",
    [(-0.29, -0.1), (0.25, -0.1), (0.25, -0.51), (-0.29, -0.51)],
    -0.57,
    0.02,
    glass,
    root,
    0.0,
)
face(
    "Sticker_mountain",
    [(-0.29, -0.47), (-0.10, -0.20), (0.02, -0.38), (0.11, -0.27), (0.25, -0.47)],
    -0.589,
    0.015,
    mint,
    root,
    0.0,
)
sphere("Sticker_sun", (0.12, -0.61, -0.17), (0.075, 0.017, 0.075), shine, root)

# 奖杯使用旋转曲面制作杯身。
root = group(0, -1.75)
rounded("Trophy_base", 0, 0, -1.0, 1.68, 0.43, 0.85, brown, root, 0.10)
rounded("Trophy_plaque", 0, -0.46, -0.99, 0.89, 0.21, 0.04, gold, root, 0.025)
tube("Trophy_stem", (0, 0, -0.81), (0, 0, -0.22), 0.135, gold, root)
profile = [
    (0.13, -0.28),
    (0.34, -0.20),
    (0.54, -0.05),
    (0.70, 0.18),
    (0.80, 0.48),
    (0.87, 0.84),
    (0.80, 0.88),
    (0.73, 0.49),
    (0.63, 0.23),
    (0.46, 0.07),
    (0.20, -0.08),
    (0.13, -0.08),
]
verts = []
for rr, z in profile:
    for j in range(64):
        a = j * math.tau / 64
        verts.append((rr * math.cos(a), rr * math.sin(a), z))
faces = []
for k in range(len(profile) - 1):
    for j in range(64):
        faces.append(
            (
                k * 64 + j,
                k * 64 + (j + 1) % 64,
                (k + 1) * 64 + (j + 1) % 64,
                (k + 1) * 64 + j,
            )
        )
mesh = bpy.data.meshes.new("Trophy_bowl")
mesh.from_pydata(verts, [], faces)
for p in mesh.polygons:
    p.use_smooth = True
obj = bpy.data.objects.new("Trophy_bowl", mesh)
scene.collection.objects.link(obj)
attach(obj, "Trophy_bowl", gold, root)
for side in (-1, 1):
    obj = ring("Trophy_handle", (side * 0.78, 0.025, 0.37), 0.39, 0.092, gold, root)
    obj.scale.z = 1.16
star("Trophy_star", 0, -0.80, 0.39, 0.31, shine, root)

# 齿轮的环形几何保留真正的中孔。
root = group(3.5, -1.75)
verts = []
for y in (-0.23, 0.23):
    for j in range(80):
        a = j * math.tau / 80
        radius = 1.12 if j % 8 in (1, 2, 3, 4) else 0.91
        verts.append((radius * math.sin(a), y, radius * math.cos(a)))
    for j in range(80):
        a = j * math.tau / 80
        verts.append((0.41 * math.sin(a), y, 0.41 * math.cos(a)))
faces = []
for j in range(80):
    n = (j + 1) % 80
    faces += [
        (j, n, n + 80, j + 80),
        (j + 160, j + 240, n + 240, n + 160),
        (j, j + 160, n + 160, n),
        (j + 80, n + 80, n + 240, j + 240),
    ]
mesh = bpy.data.meshes.new("Gear_mesh")
mesh.from_pydata(verts, [], faces)
mesh.update()
obj = bpy.data.objects.new("Gear", mesh)
scene.collection.objects.link(obj)
attach(obj, "Gear", chrome, root)
mod = obj.modifiers.new("Machined_edges", "BEVEL")
mod.width = 0.065
mod.segments = 4
obj.modifiers.new("Weighted_normals", "WEIGHTED_NORMAL")
ring("Teal_inner_ring", (0, -0.26, 0), 0.44, 0.058, teal, root)
for a in (0, math.pi / 2, math.pi, math.pi * 1.5):
    sphere(
        "Gear_fastener",
        (0.70 * math.sin(a), -0.26, 0.70 * math.cos(a)),
        (0.047, 0.024, 0.047),
        ivory,
        root,
    )

# 用同一比例放大道具，留出足够的透明裁切边缘。
for obj, dx, dz in zip(
    [o for o in scene.objects if o.type == "EMPTY"],
    (0.04, -0.013, -0.004, 0, 0.004, 0),
    (0.175, -0.004, -0.035, -0.0875, 0.131, 0),
):
    obj.scale = (1.10, 1.10, 1.10)
    obj.location.x += dx
    obj.location.z += dz

camera = bpy.data.cameras.new("Camera")
camera.type = "ORTHO"
camera.ortho_scale = 10.5
obj = bpy.data.objects.new("Camera", camera)
scene.collection.objects.link(obj)
obj.location = (0, -30, 0)
obj.rotation_euler = (math.pi / 2, 0, 0)
scene.camera = obj
for location, energy, size, color in [
    ((-8, -12, 12), 1600, 7, (1, 0.86, 0.66)),
    ((7, -10, 5), 1050, 8, (0.67, 0.84, 1)),
    ((0, 5, 12), 2200, 6, (1, 0.89, 0.63)),
]:
    data = bpy.data.lights.new("Softbox", "AREA")
    data.energy = energy
    data.shape = "DISK"
    data.size = size
    data.color = color
    obj = bpy.data.objects.new("Softbox", data)
    scene.collection.objects.link(obj)
    obj.location = location
    obj.rotation_euler = (Vector((0, 0, 0)) - obj.location).to_track_quat("-Z", "Y").to_euler()
scene.render.filepath = str(output)
bpy.ops.render.render(write_still=True)
print("ICON_SHEET_OK", scene.render.resolution_x, scene.render.resolution_y, str(output))
