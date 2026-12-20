"""同一 GLB 的后门分镜，全部姿态共用一个正交相机，避免逐帧自动取景抖动。"""
import math

import bpy
from mathutils import Matrix, Vector
import numpy as np


def proof(op, work):
    scene = bpy.context.scene
    hinges = [scene.objects["RearHinge"+side] for side in ("Left", "Right")]
    rest = [hinge.matrix_basis.copy() for hinge in hinges]
    rear = op == "REAR"
    # 0 为关门，7 为停稳，8 只在开门回弹时经过。背面三视图取关、半开、停稳。
    poses = (0, 3.5, 7) if rear else range(9)
    count = len(poses)
    width, height = (512, 448) if rear else (216, 384)
    cam = bpy.data.cameras.new("Fixed")
    camera = bpy.data.objects.new("Fixed", cam)
    scene.collection.objects.link(camera)
    scene.camera = camera
    cam.type = "ORTHO"
    cam.sensor_fit = "HORIZONTAL"
    cam.ortho_scale = 3.91 if rear else 2.95
    target = Vector((0, 1.55, 1.49) if rear else (0, .23, 1.14))
    pitch = math.radians(14 if rear else 58)
    view = Vector((0, math.cos(pitch)*(1 if rear else -1), math.sin(pitch)))
    camera.location = target + view*10
    camera.rotation_euler = (-view).to_track_quat("-Z", "Y").to_euler()
    for label, pos, power, size in (("Main", (-4,-5,7), 710, 5), ("Side", (5,1,5), 430, 5),
                                    ("Rim", (-2,6,5), 570, 4)):
        lamp = bpy.data.lights.new(label, "AREA")
        lamp.energy, lamp.size = power, size
        lamp.shape = "DISK"
        obj = bpy.data.objects.new(label, lamp)
        scene.collection.objects.link(obj)
        obj.location = pos
        obj.rotation_euler = (Vector((0,0,1))-obj.location).to_track_quat("-Z","Y").to_euler()
    scene.world = bpy.data.worlds.new("World")
    scene.world.use_nodes = True
    scene.world.node_tree.nodes["Background"].inputs["Strength"].default_value = .45
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 24
    scene.cycles.use_denoising = False
    scene.render.resolution_x, scene.render.resolution_y = width, height
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.filepath = str(work / "pose.png")
    strip = np.empty((height, width*count, 4), dtype=np.float32)
    for frame, pose in enumerate(poses):
        for hinge, zero in zip(hinges, rest):
            angle = math.radians(hinge["overshootDegrees"] if pose == 8 else hinge["swingDegrees"] * pose/7)
            hinge.matrix_basis = zero @ Matrix.Rotation(angle, 4, 'Z')
        bpy.ops.render.render(write_still=True)
        image = bpy.data.images.load(scene.render.filepath, check_existing=False)
        strip[:,width*frame:width*(frame+1)] = np.asarray(image.pixels[:], dtype=np.float32).reshape(height,width,4)
        bpy.data.images.remove(image)
    output = bpy.data.images.new("DoorProof", width*count, height, alpha=True)
    output.pixels.foreach_set(strip.ravel())
    output.filepath_raw = str(work / "image.png")
    output.file_format = "PNG"
    output.save()
