"""方块大头与火柴人四肢。正面 −Y，脚底 Z=0，姿态使用真实对象关键帧。"""
import math

import bpy
from mathutils import Vector

STYLES = ("default", "sky", "sun", "pixel", "sketch")
POSES = {"stand": 1, "run_first": 2, "run_last": 9, "run_loop": 10}


def material(name, color, roughness=.48):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    shader = m.node_tree.nodes["Principled BSDF"]
    shader.inputs["Base Color"].default_value = (*color, 1)
    shader.inputs["Roughness"].default_value = roughness
    return m


def empty(name, position=(0, 0, 0), parent=None):
    obj = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(obj)
    obj.parent = parent
    obj.location = position
    return obj


def finish(obj, name, mat, parent):
    obj.name = name
    obj.parent = parent
    obj.data.materials.append(mat)
    return obj


def box(name, dimensions, bevel, mat, parent):
    bpy.ops.mesh.primitive_cube_add()
    obj = finish(bpy.context.object, name, mat, parent)
    obj.scale = Vector(dimensions) / 2
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    mod = obj.modifiers.new("RoundedEdges", "BEVEL")
    mod.width, mod.segments = bevel, 4
    mod.harden_normals = True
    obj.modifiers.new("SurfaceNormals", "WEIGHTED_NORMAL").keep_sharp = True
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj


def ball(name, radius, mat, parent):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=8, radius=radius)
    obj = finish(bpy.context.object, name, mat, parent)
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj


def rod(name, radius, mat, parent):
    bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=radius, depth=1)
    obj = finish(bpy.context.object, name, mat, parent)
    mod = obj.modifiers.new("SoftEnds", "BEVEL")
    mod.width, mod.segments = radius, 4
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj


def key(obj, frame):
    for path in ("location", "rotation_quaternion", "scale"):
        obj.keyframe_insert(path, frame=frame, group=obj.name)


def segment(obj, a, b, frame):
    start, end = Vector(a), Vector(b)
    obj.location = (start + end) / 2
    obj.rotation_mode = "QUATERNION"
    obj.rotation_quaternion = (end - start).to_track_quat("Z", "Y")
    obj.scale = (1, 1, (end - start).length)
    key(obj, frame)


def build(style):
    if style not in STYLES:
        raise ValueError("Unknown passenger style: " + str(style))
    colors = {"default": (1, .205, .021), "sky": (.025, .56, .73),
              "sun": (1, .55, .035), "pixel": (.47, .19, .87), "sketch": (.08, .63, .34)}
    paint = material("Paint", colors[style], .39)
    face = material("Face", (.008, .023, .035))
    root = empty("Passenger")
    root["style"] = style
    root["pose_frames"] = str(POSES)
    for name, value in POSES.items():
        root["pose_" + name] = value
    head = empty("Head", parent=root)
    radius = {"default": .09, "sky": .15, "sun": .11, "pixel": .045, "sketch": .18}[style]
    cranium = box("HeadShape", (1, .84, .78), radius, paint, head)
    cranium.location.z = .39
    # 五款只改变头缘，共用站姿和步态。
    if style == "sun":
        amber = material("Amber", (.82, .26, .035))
        for side in (-1, 1):
            ear = ball("Ear" + str(side), .125, paint, head)
            ear.location = (side * .35, .27, .78)
            ear.scale = (1, .94, 1)
            inset = ball("EarInset" + str(side), .076, amber, head)
            inset.location = (side * .35, .18, .795)
            inset.scale = (1, .5, 1)
    elif style == "pixel":
        for side in (-1, 1):
            tab = box("HeadCorner" + str(side), (.18, .265, .091), .012, paint, head)
            tab.location = (side * .352, .279, .805)
    elif style == "sketch":
        ridge = box("HeadRidge", (.60, .29, .14), .066, paint, head)
        ridge.location = (0, .218, .79)
    elif style == "sky":
        ivory = material("Cotton", (.97, .92, .77))
        navy = material("Band", (.02, .13, .22))
        band = box("HatBand", (.68, .67, .111), .054, navy, head)
        band.location = (0, -.01, .795)
        crown = box("HeadCap", (.728, .685, .158), .076, ivory, head)
        crown.location = (0, -.015, .898)
        visor = box("Visor", (.53, .255, .05), .024, navy, head)
        visor.location = (0, -.36, .789)
    for side in (-1, 1):
        eye = ball("Eye" + str(side), .049, face, head)
        eye.location = (side * .183, -.419, .37)
        eye.scale = (.82, .28, 1.15)
    # 微笑使用曲线圆管，几何随头部移动，背面和侧面不加脸。
    curve = bpy.data.curves.new("Smile", "CURVE")
    curve.dimensions = "3D"
    curve.resolution_u = 2
    curve.bevel_depth, curve.bevel_resolution = .013, 2
    spline = curve.splines.new("POLY")
    spline.points.add(10)
    for i, point in enumerate(spline.points):
        x = (i / 10 - .5) * .16
        point.co = (x, -.425, .215 + 5.6 * x*x, 1)
    mouth = bpy.data.objects.new("Smile", curve)
    bpy.context.collection.objects.link(mouth)
    mouth.parent = head
    mouth.data.materials.append(face)
    # 转成普通网格，以 GLB 的固定几何交付。
    bpy.ops.object.select_all(action="DESELECT")
    mouth.select_set(True)
    bpy.context.view_layer.objects.active = mouth
    bpy.ops.object.convert(target="MESH")
    # 躯干直接接入头底；四肢各用一根连续圆棍，不显示髋片和肘膝关节。
    torso = box("Torso", (.245, .23, .47), .099, paint, root)
    parts = {}
    for side, name in ((-1, "L"), (1, "R")):
        parts[name] = {
            "arm": rod(name + "Arm", .039, paint, root),
            "hand": ball(name + "Hand", .073, paint, root),
            "leg": rod(name + "Leg", .045, paint, root),
            "shoe": box(name + "Foot", (.148, .235, .107), .05, paint, root),
        }
    scene = bpy.context.scene
    scene.render.fps = 24
    scene.frame_start, scene.frame_end = POSES["stand"], POSES["run_loop"]
    for frame in range(scene.frame_start, scene.frame_end + 1):
        running = frame >= POSES["run_first"]
        phase = ((frame - 2) % 8) * math.tau / 8 if running else 0
        bob = -.035 * math.cos(phase * 2) if running else 0
        hip_z = .43 + bob
        torso.location = (0, -.015 if running else 0, hip_z + .205)
        torso.rotation_mode = "QUATERNION"
        if running:
            torso.rotation_quaternion = (math.cos(.06), math.sin(.06), 0, 0)
        else:
            torso.rotation_quaternion = (1, 0, 0, 0)
        key(torso, frame)
        head.location = (0, -.055 if running else 0, .86 + bob)
        head.rotation_mode = "QUATERNION"
        if running:
            head.rotation_quaternion = (math.cos(.035), .024, .016 * math.sin(phase), .02 * math.cos(phase))
            head.rotation_quaternion.normalize()
        else:
            head.rotation_quaternion = (1, 0, 0, 0)
        key(head, frame)
        for side, name in ((-1, "L"), (1, "R")):
            p = parts[name]
            angle = phase + (math.pi if side < 0 else 0)
            stride = math.sin(angle) if running else 0
            swing = math.cos(angle) if running else 0
            # 两条腿反相迈步。前腿触地，后腿回收时脚跟抬起。
            # 腿根嵌进躯干的圆角内，侧看或迈步时也保持相连。
            hip = (side * .072, 0, hip_z + .04)
            lift = max(0, swing) * .193 + .036 * stride ** 2
            foot = (side * .13, -.10 - stride * .216, .054 + lift)
            shoulder = (side * .10, -.01, .765 + bob)
            hand = (side * .39, -.32 + stride * .17, .38 + bob + swing * .045)
            if running:
                # 连续手臂随对侧腿摆动，沿用原手部轨迹和八步节奏。
                hand = (side * .354, -.19 + stride * .26, .465 + bob - stride * .105 + swing * .054)
            segment(p["arm"], shoulder, hand, frame)
            segment(p["leg"], hip, foot, frame)
            for part_name, pos in (("hand", hand), ("shoe", foot)):
                obj = p[part_name]
                obj.location = pos
                obj.rotation_mode = "QUATERNION"
                key(obj, frame)
    # 采样关键帧使用线性插值，循环由消费方选择 2..9 的八个相位。
    for obj in bpy.context.scene.objects:
        if not obj.animation_data or not obj.animation_data.action:
            continue
        action = obj.animation_data.action
        if hasattr(action, "fcurves"):
            for fc in action.fcurves:
                for point in fc.keyframe_points:
                    point.interpolation = "LINEAR"
    scene.frame_set(1)
    bpy.context.view_layer.update()
    return root
