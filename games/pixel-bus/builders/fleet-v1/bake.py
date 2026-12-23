"""从同一份 GLB 生成商店肖像或三层九帧关卡图。"""
import math

import bpy
from mathutils import Matrix, Vector
import numpy as np


def studio(portrait):
    scene = bpy.context.scene
    cam = bpy.data.cameras.new("Studio")
    camera = bpy.data.objects.new("Studio", cam)
    scene.collection.objects.link(camera)
    scene.camera = camera
    cam.type = "ORTHO"
    cam.sensor_fit = "HORIZONTAL"
    cam.ortho_scale = 5.46 if portrait else 2.94
    target = Vector((0, 0, 1.14) if portrait else (0, .208, 1.14))
    yaw, pitch = map(math.radians, (46, 22) if portrait else (0, 55))
    view = Vector((math.sin(yaw)*math.cos(pitch), -math.cos(yaw)*math.cos(pitch), math.sin(pitch)))
    camera.location = target + view*10
    camera.rotation_euler = (-view).to_track_quat("-Z", "Y").to_euler()
    for label, pos, power, size in (("Sun", (-4,-5,7), 820, 4), ("Fill", (5,1,5), 390, 5),
                                    ("Edge", (-2,6,5), 660, 3)):
        lamp = bpy.data.lights.new(label, "AREA")
        lamp.energy, lamp.size = power, size
        lamp.shape = "DISK"
        obj = bpy.data.objects.new(label, lamp)
        scene.collection.objects.link(obj)
        obj.location = pos
        obj.rotation_euler = (Vector((0,0,1))-obj.location).to_track_quat("-Z","Y").to_euler()
    scene.world = bpy.data.worlds.new("World")
    scene.world.use_nodes = True
    scene.world.node_tree.nodes["Background"].inputs["Strength"].default_value = .46
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 84 if portrait else 18
    scene.cycles.max_bounces = 3
    scene.cycles.use_denoising = False
    scene.render.resolution_x, scene.render.resolution_y = (512,384) if portrait else (216,396)
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    return scene


def take(scene):
    hinges = [scene.objects["RearHinge"+side] for side in ("Left", "Right")]
    rest = [hinge.matrix_basis.copy() for hinge in hinges]
    frames = []
    for frame in range(9):
        for hinge, zero in zip(hinges, rest):
            degrees = hinge["overshootDegrees"] if frame == 8 else hinge["swingDegrees"] * frame/7
            hinge.matrix_basis = zero @ Matrix.Rotation(math.radians(degrees), 4, 'Z')
        bpy.ops.render.render(write_still=True)
        image = bpy.data.images.load(scene.render.filepath, check_existing=False)
        frames.append(np.array(image.pixels[:], dtype=np.float32).reshape(396,216,4)[::-1])
        bpy.data.images.remove(image)
    for hinge, zero in zip(hinges, rest):
        hinge.matrix_basis = zero
    return np.stack(frames)


def mask_materials(scene):
    # 直接由材质身份分离金属、玻璃、灯罩；任意车漆颜色都不会污染蒙版。
    scene.view_settings.view_transform = "Standard"
    scene.cycles.samples = 4
    for mat in bpy.data.materials:
        if not mat.use_nodes:
            continue
        tree = mat.node_tree
        tree.nodes.clear()
        out = tree.nodes.new("ShaderNodeOutputMaterial")
        flat = tree.nodes.new("ShaderNodeEmission")
        v = float(mat.name == "Paint")
        flat.inputs[0].default_value = (v,v,v,1)
        tree.links.new(flat.outputs[0], out.inputs["Surface"])


def sample(images, bounds):
    # 用关门轮廓标定全部姿态，车轮不随门扇移动。坐标按像素中心计算。
    l,t,r,b = bounds
    y,x = np.mgrid[0:264,0:144]
    u = (x+.5-11)*(r-l)/122+l-.5
    v = (y+.5-47)*(b-t)/210+t-.5
    i,j = np.floor(u).astype(int), np.floor(v).astype(int)
    padded = np.pad(images, ((0,0),(2,2),(2,2),(0,0)))
    result = np.zeros((9,264,144,4), dtype=np.float32)
    for dx in (0,1):
        for dy in (0,1):
            weight = (1-abs(u-i-dx))*(1-abs(v-j-dy))
            result += padded[:, np.clip(j+dy+2,0,399), np.clip(i+dx+2,0,219)]*weight[...,None]
    return result


def layers(scene):
    shader = bpy.data.materials["Paint"].node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (.58,.58,.58,1)
    beauty = take(scene)
    mask_materials(scene)
    mask = take(scene)
    y,x = np.where(beauty[0,:,:,3] > .5)
    bounds = (x.min(),y.min(),x.max()+1,y.max()+1)
    paint = sample(mask, bounds)[...,0:1]
    pixels = sample(beauty, bounds)
    alpha = pixels[...,3:4]
    # 在抗锯齿边缘只覆盖一次，避免把车身边缘画成黑边。
    coverage = np.clip((paint-.035)/.93,0,1)
    light = pixels[...,0:3].mean(axis=3, keepdims=True)
    shade = np.zeros_like(pixels)
    detail = pixels.copy()
    shine = np.zeros_like(pixels)
    shade[...,0:3] = np.clip(light*1.32,.045,1)
    shade[...,3:4] = alpha * (coverage > 0)
    detail[...,3:4] = alpha*(1-coverage)
    shine[...,0:3] = 1
    shine[...,3:4] = np.clip((light-.758)*1.49,0,.45)*alpha*coverage
    return np.vstack([np.hstack(row) for row in (shade,detail,shine)])


def render(op, work):
    portrait = op == "PORTRAIT"
    scene = studio(portrait)
    path = str(work / "image.png")
    if portrait:
        scene.render.filepath = path
        bpy.ops.render.render(write_still=True)
        return
    scene.render.filepath = str(work / "pose.png")
    sheet = layers(scene)
    out = bpy.data.images.new("Drive",1296,792,alpha=True)
    out.pixels.foreach_set(sheet[::-1].ravel())
    out.filepath_raw = path
    out.file_format = "PNG"
    out.save()
