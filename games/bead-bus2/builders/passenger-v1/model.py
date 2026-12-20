"""无五官方块乘客：大头、短躯干与四根完整弯曲肢体，只用对象变换动画。"""
import math

import bpy
from mathutils import Quaternion, Vector

STYLES = ("default", "sky", "sun", "pixel", "sketch")
POSES = {"stand": 1, "run_first": 2, "run_last": 9, "run_loop": 10}


def material(name, color, roughness=.36):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = mat.node_tree.nodes["Principled BSDF"]
    shader.inputs["Base Color"].default_value = (*color, 1)
    shader.inputs["Roughness"].default_value = roughness
    return mat


def empty(name, position=(0, 0, 0), parent=None):
    obj = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(obj)
    obj.parent, obj.location = parent, position
    return obj


def finish(obj, name, mat, parent):
    obj.name, obj.parent = name, parent
    obj.data.materials.append(mat)
    for polygon in obj.data.polygons:
        polygon.use_smooth = True
    return obj


def box(name, dimensions, bevel, mat, parent, segments=5):
    bpy.ops.mesh.primitive_cube_add()
    obj = finish(bpy.context.object, name, mat, parent)
    obj.scale = Vector(dimensions) / 2
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    mod = obj.modifiers.new("RoundedEdges", "BEVEL")
    mod.width, mod.segments = bevel, segments
    mod.harden_normals = True
    obj.modifiers.new("SurfaceNormals", "WEIGHTED_NORMAL").keep_sharp = True
    return obj


def limb(name, controls, radii, mat, parent):
    """沿三次贝塞尔中心线铺变径圆环，末端收成半球；整条肢体是一个封闭网格。"""
    controls = [Vector(point) for point in controls]
    centers, widths = [], []
    samples, sides = 20, 16
    for i in range(samples + 1):
        t, u = i / samples, 1 - i / samples
        weights = (u ** 3, 3 * u * u * t, 3 * u * t * t, t ** 3)
        centers.append(sum((p * w for p, w in zip(controls, weights)), Vector()))
        widths.append(sum(r * w for r, w in zip(radii, weights)))
    end, tangent, radius = centers[-1], (centers[-1] - centers[-2]).normalized(), widths[-1]
    # 球头与管身共用圆环，不另挂手球、脚片或关节。
    for step in range(1, 5):
        angle = step * math.pi / 10
        centers.append(end + tangent * radius * math.sin(angle))
        widths.append(radius * math.cos(angle))
    vertices, faces = [], []
    for i, (center, width) in enumerate(zip(centers, widths)):
        direction = (centers[min(i + 1, len(centers) - 1)] - centers[max(0, i - 1)]).normalized()
        normal = direction.cross(Vector((1, 0, 0))).normalized()
        binormal = direction.cross(normal).normalized()
        for side in range(sides):
            angle = side * math.tau / sides
            vertices.append(center + width * (normal * math.cos(angle) + binormal * math.sin(angle)))
        if i:
            for side in range(sides):
                a, b = (i - 1) * sides + side, (i - 1) * sides + (side + 1) % sides
                faces.append((a, b, b + sides, a + sides))
    # 肩髋端埋入躯干；两端封闭，不依赖曲线、骨骼或形变扩展。
    faces.append(tuple(reversed(range(sides))))
    tip = len(vertices)
    vertices.append(end + tangent * radius)
    last = (len(centers) - 1) * sides
    for side in range(sides):
        faces.append((last + side, last + (side + 1) % sides, tip))
    mesh = bpy.data.meshes.new(name + "Mesh")
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return finish(obj, name, mat, parent)


def key(obj, frame, position, pitch=0, roll=0, scale=(1, 1, 1)):
    obj.location = position
    obj.scale = scale
    obj.rotation_mode = "QUATERNION"
    obj.rotation_quaternion = Quaternion((1, 0, 0), math.radians(pitch)) @ Quaternion((0, 1, 0), math.radians(roll))
    for path in ("location", "rotation_quaternion", "scale"):
        obj.keyframe_insert(path, frame=frame, group=obj.name)


def build(style):
    if style not in STYLES:
        raise ValueError("Unknown passenger style: " + str(style))
    colors = {"default": (1, .06, .028), "sky": (.025, .56, .73),
              "sun": (1, .55, .035), "pixel": (.48, .15, .86), "sketch": (.08, .63, .34)}
    paint = material("Paint", colors[style])
    root = empty("Passenger")
    root["style"], root["pose_frames"] = style, str(POSES)
    for name, value in POSES.items():
        root["pose_" + name] = value
    head = empty("Head", parent=root)
    # 关卡会密排头顶，圆角过大会让相邻两行的交点漏出底色。
    radius = {"default": .115, "sky": .105, "sun": .125, "pixel": .075, "sketch": .095}[style]
    cranium = box("HeadShape", (1, .84, .96), radius, paint, head, 1 if style == "pixel" else 5)
    cranium.location.z = .48
    torso = box("Torso", (.32, .29, .40), .14, paint, root)
    parts = {}
    for side, name in ((-1, "L"), (1, "R")):
        parts[name] = {
            "arm": limb(name + "Arm", ((0, 0, 0), (side * .18, .075, -.19),
                                         (side * .25, -.105, -.305), (side * .20, -.21, -.205)),
                        (.052, .095, .067, .088), paint, root),
            "leg": limb(name + "Leg", ((0, 0, 0), (side * .056, .022, -.16),
                                         (side * .045, -.026, -.31), (side * .045, -.14, -.30)),
                        (.065, .112, .079, .103), paint, root),
        }
    scene = bpy.context.scene
    scene.render.fps = 24
    scene.frame_start, scene.frame_end = POSES["stand"], POSES["run_loop"]
    for frame in range(scene.frame_start, scene.frame_end + 1):
        running = frame >= POSES["run_first"]
        phase = ((frame - 2) % 8) * math.tau / 8 if running else 0
        bob = .015 * math.sin(phase) ** 2 if running else 0
        hip_z = (.44 if running else .40) + bob
        key(torso, frame, (0, -.02 if running else 0, (.635 if running else .515) + bob),
            12 if running else 0, scale=(1, 1, 1.35 if running else 1))
        # 跑步向 −Y 前倾 15°；底边仍与躯干重叠，避免颈缝和独立关节。
        key(head, frame, (0, -.035 if running else 0, (.85 if running else .65) + bob), 15 if running else 0)
        for side, name in ((-1, "L"), (1, "R")):
            angle = phase + (math.pi if side < 0 else 0)
            stride = math.sin(angle) if running else 0
            counter = math.cos(angle) if running else 0
            # 正弦推进前后迈步，余弦只在回收半周抬腿，避免两脚同时缩到头后。
            leg_pitch = (18 - 47 * stride + 32 * max(0, -stride) + 68 * max(0, counter)) if running else 0
            # 弯曲末端保留半握轮廓，后手抛起、前手低于头底。
            arm_pitch = 124 * math.sqrt(max(0, stride)) - 38 * math.sqrt(max(0, -stride))
            # 肩、髋根部始终埋进躯干，完整弯肢绕根部摆动。
            key(parts[name]["arm"], frame,
                (side * .085, -.025, (.62 if running else .615) + bob + .008 * counter), arm_pitch, side * -4)
            key(parts[name]["leg"], frame,
                (side * .08, 0, hip_z + (.012 * counter if running else 0)), leg_pitch)
    for obj in scene.objects:
        if obj.animation_data and obj.animation_data.action:
            action = obj.animation_data.action
            if hasattr(action, "fcurves"):
                for curve in action.fcurves:
                    for point in curve.keyframe_points:
                        point.interpolation = "LINEAR"
    scene.frame_set(1)
    bpy.context.view_layer.update()
    return root
