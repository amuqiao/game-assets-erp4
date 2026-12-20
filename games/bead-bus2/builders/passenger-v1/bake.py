"""同一份动画 GLB 的三种正交取景。图集第 0 格站立，1–8 跑步。"""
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
    scene.cycles.samples = {"DRIVE": 8, "RUN": 16, "PORTRAIT": 96}[op]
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
        # 满屏乘客只显示无装饰头顶色块，关卡使用灰模受光。
        for mat in bpy.data.materials:
            if mat.use_nodes and mat.node_tree.nodes.get("Principled BSDF"):
                mat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (.68,.68,.68,1)
    else:
        scene.view_settings.view_transform = "Standard"
        scene.view_settings.exposure = -.26
        scene.world.node_tree.nodes["Background"].inputs["Strength"].default_value = .9
        # 让头部朝向跑动的一面更亮，弯臂与躯干之间保留明暗分界。
        key = bpy.data.objects["Key"]
        key.location = (-1, -4, 3.2)
        key.rotation_euler = (Vector((0, 0, 1)) - key.location).to_track_quat("-Z", "Y").to_euler()
        key.data.energy = 380
        bpy.data.lights["Softbox"].energy = 175
    return scene


def view(scene, width, target_z, yaw, elevation, target_y=0):
    yaw, elevation = map(math.radians, (yaw, elevation))
    look = Vector((math.sin(yaw)*math.cos(elevation), -math.cos(yaw)*math.cos(elevation), math.sin(elevation)))
    camera = scene.camera
    camera.data.ortho_scale = width
    camera.location = Vector((0,target_y,target_z)) + look * 8
    camera.rotation_euler = (-look).to_track_quat("-Z", "Y").to_euler()


def shot(scene, frame, size):
    scene.frame_set(frame)
    scene.render.resolution_x, scene.render.resolution_y = size
    bpy.ops.render.render(write_still=True)
    image = bpy.data.images.load(scene.render.filepath, check_existing=False)
    pixels = np.array(image.pixels[:], dtype=np.float32).reshape(size[1], size[0], 4)[::-1]
    bpy.data.images.remove(image)
    return pixels


def drive(scene):
    # 固定头部正交取景，四肢按原件八步渲染。各组相机不随相位改变。
    # 蒙皮的网格与控制骨骼独立，按可见部件选择机位。
    head_parts = {bpy.data.objects["HeadShape"]}
    meshes = [obj for obj in scene.objects if obj.type == "MESH"]
    visible = {obj for obj in meshes if not obj.hide_render}
    scene.frame_set(1)
    scene.render.pixel_aspect_y = 1.04

    def layer(parts, frame, target_z, elevation, target_y=0, width=48 / 46):
        for obj in meshes:
            obj.hide_render = obj not in parts or obj not in visible
        view(scene, width, target_z, 0, elevation, target_y)
        return shot(scene, frame, (144,180)).reshape(60,3,48,3,4).mean(axis=(1,3))

    def over(front, back):
        a = front[...,3:4]
        out = front * a + back * (1 - a)
        out[...,3] = front[...,3] + back[...,3] * (1 - front[...,3])
        return out

    cap = layer(head_parts, 1, 1.25, 85, -.136)
    cap[...,3] = cap[...,3] > .35
    light = cap[...,:3].mean(axis=2)
    y,x = np.mgrid[:60,:48]
    # 中部清除光照色偏，外缘保留真实倒角受光；二值覆盖避免密排接缝露底。
    weight = np.clip(np.minimum((22 - abs(x - 23)) / 10, (23 - abs(y - 18.5)) / 14.5), 0, 1)
    light *= (1 - .10 * x / 47) * 1.08
    light += (1 - light) * weight
    cap[...,:3] = light[...,None]
    cap[44:] = 0
    legs = {obj for obj in meshes if obj.name.endswith(("Leg", "Shoe"))}
    arms = {obj for obj in meshes if obj.name.endswith(("Arm", "Glove"))}
    cells = []
    for frame in range(1,10):
        if frame == 1:
            # 只露两只鞋尖，双臂和躯干留在头部之后。
            body = layer(legs, frame, 1.25, 85, .045, width=1.15)
        else:
            # 低机位看清抬脚，手臂保留俯视摆幅。各组均复用原动画，不写临时关键帧。
            feet = layer(legs, frame, .508, 35)
            hands = layer(arms, frame, .553, 28)
            body = over(hands, feet)
        combined = over(cap, body)
        combined[...,:3] = combined[...,:3].mean(axis=2)[...,None]
        combined[:,[0,-1]] = 0
        combined[[0,-1]] = 0
        combined[combined[...,3] < .01] = 0
        cells.append(combined)
    return np.hstack(cells)


def render(op, work):
    scene = studio(op)
    scene.render.filepath = str(work / "pose.png")
    if op == "DRIVE":
        sheet = drive(scene)
    elif op == "RUN":
        view(scene, 2.4, 1.0, -60, 2)
        sheet = np.hstack([shot(scene, f, (256,256)) for f in range(2,10)])
    elif op == "PORTRAIT":
        # 近水平侧前方机位露出躯干；第 8 帧近手后摆、远手前驱、后脚回收。
        view(scene, 2.24, .99, -58, 1, -.11)
        sheet = shot(scene, 8, (384,384))
    else:
        raise ValueError("Unknown passenger output")
    out = bpy.data.images.new("PassengerSheet", sheet.shape[1], sheet.shape[0], alpha=True)
    out.pixels.foreach_set(sheet[::-1].ravel())
    out.filepath_raw = str(work / "image.png")
    out.file_format = "PNG"
    out.save()
