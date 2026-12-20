"""同一份动画 GLB 的三种正交取景。图集第 0 格站立，1–8 跑步，9 收腿。"""
import math

import bpy
import numpy as np
from mathutils import Vector


def studio(op):
    scene = bpy.context.scene
    cam = bpy.data.cameras.new("Studio")
    obj = bpy.data.objects.new("Studio", cam)
    scene.collection.objects.link(obj)
    scene.camera = obj
    cam.type = "ORTHO"
    cam.sensor_fit = "HORIZONTAL"
    scene.render.engine = "CYCLES"
    scene.cycles.samples = {"DRIVE": 8, "RUN": 16, "PORTRAIT": 48}[op]
    scene.cycles.max_bounces = 2
    scene.cycles.use_denoising = False
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.world = bpy.data.worlds.new("Sky")
    scene.world.use_nodes = True
    scene.world.node_tree.nodes["Background"].inputs["Color"].default_value = (.6, .68, .77, 1)
    scene.world.node_tree.nodes["Background"].inputs["Strength"].default_value = .64
    for label, xyz, power, size in (("Key", (-3,-4,6), 470, 4),
                                     ("Softbox", (4,-2,3), 140, 4),
                                     ("Rim", (1,3,4), 310, 3)):
        lamp = bpy.data.lights.new(label, "AREA")
        lamp.energy, lamp.size = power, size
        lamp.shape = "DISK"
        light = bpy.data.objects.new(label, lamp)
        scene.collection.objects.link(light)
        light.location = xyz
        light.rotation_euler = (Vector((0,0,1)) - light.location).to_track_quat("-Z","Y").to_euler()
    if op == "DRIVE":
        # 满屏乘客只显示头顶色块。关卡使用灰模受光，面部只在正面展示时出现。
        for part in scene.objects:
            if part.type == "MESH" and part.active_material:
                part.hide_render = part.active_material.name == "Face"
        for mat in bpy.data.materials:
            if mat.use_nodes and mat.node_tree.nodes.get("Principled BSDF"):
                mat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (.68,.68,.68,1)
    else:
        scene.view_settings.view_transform = "Standard"
        scene.view_settings.exposure = -.75
    return scene


def view(scene, width, target_z, yaw, elevation):
    yaw, elevation = map(math.radians, (yaw, elevation))
    look = Vector((math.sin(yaw)*math.cos(elevation), -math.cos(yaw)*math.cos(elevation), math.sin(elevation)))
    camera = scene.camera
    camera.data.ortho_scale = width
    camera.location = Vector((0,0,target_z)) + look * 8
    camera.rotation_euler = (-look).to_track_quat("-Z", "Y").to_euler()


def shot(scene, frame, size):
    scene.frame_set(frame)
    scene.render.resolution_x, scene.render.resolution_y = size
    bpy.ops.render.render(write_still=True)
    image = bpy.data.images.load(scene.render.filepath, check_existing=False)
    pixels = np.array(image.pixels[:], dtype=np.float32).reshape(size[1], size[0], 4)[::-1]
    bpy.data.images.remove(image)
    return pixels


def cell(scene, frame):
    # 先按同一头宽超采样，纵向略压缩，避免密排时露底。跑动用较低机位看清蹬腿。
    view(scene, 48 / 46, 0.91 if frame == 1 else .824, 0, 51 if frame == 1 else 39)
    raw = shot(scene, frame, (144, 240)).reshape(60, 4, 48, 3, 4)
    alpha = raw[..., 3].mean(axis=(1,3))
    light = (raw[..., :3].mean(axis=4) * raw[..., 3]).mean(axis=(1,3)) / np.maximum(alpha, .001)
    value = np.clip(light * 1.07, .23, 1)
    # 顶面消除色偏并保留灰度边缘。纯白区覆盖识色校验范围。
    y, x = np.mgrid[:60, :48]
    weight = np.clip(np.minimum(1 - (abs(x - 23.5) - 12) / 8, 1 - (abs(y - 18) - 9) / 9), 0, 1)
    value += (1 - value) * weight
    if scene.objects["Passenger"]["style"] == "sky":
        # 帽沿在识色区上方留一道弧形暗边。
        brim = np.maximum(0, 1 - np.abs(y - 8 + (x - 24)**2 / 140) / 1.35)
        value *= 1 - .38 * brim * np.clip((17 - abs(x - 24)) / 2, 0, 1)
    alpha[:, [0, -1]] = 0
    alpha[[0, -1]] = 0
    # 站姿的头顶需要连续覆盖画格，透明边只留在外沿，保留左右腿之间的空隙。
    if frame == 1:
        dense = np.flatnonzero((alpha > .5).sum(axis=1) >= 32)
        if len(dense) < 26 or dense[0] > 10 or dense[-1] < 36:
            raise ValueError("Head does not cover the standing cell")
        for row in range(7, 44):
            src = min(max(row, dense[0]), dense[-1])
            occupied = np.flatnonzero(alpha[src] > .5)
            if len(occupied) < 32:
                raise ValueError("Incomplete head surface")
            edge = np.clip(x[row], occupied[0], occupied[-1])
            value[row] = value[src, edge] * (1 - .03 * abs(src - row))
            alpha[row, 1:47] = 1
    value[alpha < .01] = 0
    return np.stack((value, value, value, alpha), axis=2)


def render(op, work):
    scene = studio(op)
    scene.render.filepath = str(work / "pose.png")
    if op == "DRIVE":
        sheet = np.hstack([cell(scene, f) for f in (1, *range(2,10), 11)])
    elif op == "RUN":
        view(scene, 2.23, .925, 32, 10)
        sheet = np.hstack([shot(scene, f, (256,256)) for f in range(2,10)])
    elif op == "PORTRAIT":
        view(scene, 2.17, .921, 21, 12)
        sheet = shot(scene, 1, (384,384))
    else:
        raise ValueError("Unknown passenger output")
    out = bpy.data.images.new("PassengerSheet", sheet.shape[1], sheet.shape[0], alpha=True)
    out.pixels.foreach_set(sheet[::-1].ravel())
    out.filepath_raw = str(work / "image.png")
    out.file_format = "PNG"
    out.save()
