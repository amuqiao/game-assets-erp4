"""乘客专用十六骨骨架，解析关节姿态与连续蒙皮；不依赖约束或运行时求解器。"""
import math

import bpy
from mathutils import Matrix, Quaternion, Vector

POSES = {"stand": 1, "run_first": 2, "run_last": 9, "run_loop": 10}


def rest_chains(side):
    return {
        "arm": ((side * .085, 0, .60), (side * .23, 0, .455), (side * .24, -.015, .30)),
        "leg": ((side * .058, 0, .385), (side * .10, .006, .27), (side * .143, -.005, .15)),
    }


def frame_matrix(a, b):
    """以局部 Y 沿骨长，固定世界 X 的投影作为横轴，避免垂直骨发生翻转。"""
    a, b = Vector(a), Vector(b)
    y_axis = (b - a).normalized()
    x_axis = Vector((1, 0, 0))
    x_axis = (x_axis - y_axis * x_axis.dot(y_axis)).normalized()
    matrix = Matrix((x_axis, y_axis, x_axis.cross(y_axis))).transposed().to_4x4()
    matrix.translation = a
    return matrix


def create_rig(root):
    data = bpy.data.armatures.new("PassengerSkeleton")
    rig = bpy.data.objects.new("PassengerRig", data)
    bpy.context.collection.objects.link(rig)
    rig.parent = root
    bpy.context.view_layer.objects.active = rig
    rig.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")

    def bone(name, a, b, parent=None):
        edit = data.edit_bones.new(name)
        edit.head, edit.tail = a, b
        direction = (Vector(b) - Vector(a)).normalized()
        edit.align_roll(Vector((1, 0, 0)).cross(direction))
        if parent:
            edit.parent = data.edit_bones[parent]
        return edit

    bone("Root", (0, 0, 0), (0, 0, .15))
    bone("Hips", (0, 0, .405), (0, 0, .48), "Root")
    bone("Spine", (0, 0, .405), (0, 0, .65), "Hips")
    bone("Head", (0, 0, .65), (0, 0, 1.13), "Spine")
    for side, label in ((-1, "L"), (1, "R")):
        chains = rest_chains(side)
        shoulder, elbow, wrist = chains["arm"]
        hip, knee, ankle = chains["leg"]
        bone(label + "UpperArm", shoulder, elbow, "Spine")
        bone(label + "Forearm", elbow, wrist, label + "UpperArm")
        bone(label + "Hand", wrist, Vector(wrist) + Vector((0, -.035, -.11)), label + "Forearm")
        bone(label + "Thigh", hip, knee, "Hips")
        bone(label + "Shin", knee, ankle, label + "Thigh")
        bone(label + "Foot", ankle, Vector(ankle) + Vector((0, -.18, -.05)), label + "Shin")
    bpy.ops.object.mode_set(mode="OBJECT")
    rig.select_set(False)
    return rig


def bind(obj, rig, weights):
    """顶点只接受显式权重，不用自动权重猜测卡通肩髋和大手大脚。"""
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    obj.parent = rig
    groups = {}
    for index, vertex in enumerate(obj.data.vertices):
        values = weights(index, vertex.co)
        total = sum(values.values())
        if not math.isclose(total, 1, abs_tol=1e-6) or any(weight < 0 for weight in values.values()):
            raise ValueError("Invalid passenger skin weights: " + obj.name)
        for name, weight in values.items():
            if weight > 0:
                if name not in groups:
                    groups[name] = obj.vertex_groups.new(name=name)
                groups[name].add([index], weight, "REPLACE")
    modifier = obj.modifiers.new("PassengerSkin", "ARMATURE")
    modifier.object = rig
    # GLB 使用线性混合蒙皮，制作预览与交付保持一致。
    modifier.use_deform_preserve_volume = False
    obj.select_set(False)


def animate(rig):
    scene = bpy.context.scene
    scene.render.fps = 24
    scene.frame_start, scene.frame_end = 1, 10
    rest = {bone.name: bone.matrix_local.copy() for bone in rig.data.bones}
    lengths = {bone.name: bone.length for bone in rig.data.bones}
    for frame in range(1, 11):
        running = frame >= 2
        phase = ((frame - 2) % 8) * math.tau / 8 if running else 0
        bob = .034 * math.sin(phase) ** 2 if running else 0
        matrices = {}

        def pose(name, a, b):
            a, b = Vector(a), Vector(b)
            matrix = frame_matrix(a, b)
            matrix = matrix @ Matrix.Diagonal((1, (b - a).length / lengths[name], 1, 1))
            matrices[name] = matrix

        def rx(vector, degrees):
            return Quaternion((1, 0, 0), math.radians(degrees)) @ Vector(vector)

        pose("Root", (0, 0, 0), (0, 0, .15))
        hips_z = (.43 if running else .405) + bob
        pose("Hips", (0, 0, hips_z), (0, 0, hips_z + .075))
        head_base = Vector((0, -.035 if running else 0, (.86 if running else .65) + bob))
        # 脊柱等长上移，躯干由权重渐变延展；不让父骨非均匀缩放给头拳引入剪切。
        pose("Spine", head_base - rx((0, 0, .245), 8 if running else 0), head_base)
        pose("Head", head_base, head_base + rx((0, 0, .48), 16 + 3 * math.sin(phase)**2 if running else 0))
        for side, label in ((-1, "L"), (1, "R")):
            chains = rest_chains(side)
            shoulder, elbow, wrist = map(Vector, chains["arm"])
            hip, knee, ankle = map(Vector, chains["leg"])
            angle = phase + (math.pi if side < 0 else 0)
            stride = math.sin(angle) if running else 0
            counter = math.cos(angle) if running else 0
            if running:
                upper_pitch = 34 + 81 * stride + 6 * counter
                elbow_bend = 44 + 6 * stride + 8 * counter + 25 * counter**2
                fore_pitch = upper_pitch - elbow_bend
                posed_shoulder = Vector((side * .085, -.025, .66 + bob))
                posed_elbow = posed_shoulder + rx(elbow - shoulder, upper_pitch)
                posed_wrist = posed_elbow + rx(wrist - elbow, fore_pitch)
                # 换步时收起后脚，让另一只脚支撑，避免两脚一起落下。
                recovery = max(0, counter) ** 2
                thigh_pitch = -61 * stride + 6 * counter - 34 * recovery
                knee_bend = 32 - 20 * stride + 20 * max(0, -stride) + 12 * counter + 53 * recovery
                shin_pitch = thigh_pitch + knee_bend
                posed_hip = Vector((hip.x, 0, hips_z - .02))
                posed_knee = posed_hip + rx(knee - hip, thigh_pitch)
                posed_ankle = posed_knee + rx(ankle - knee, shin_pitch)
                foot_pitch = -36 * max(0, stride) + 51 * max(0, -stride) + 8 * counter + 18 * recovery
            else:
                posed_shoulder, posed_elbow, posed_wrist = shoulder, elbow, wrist
                posed_hip, posed_knee, posed_ankle = hip, knee, ankle
                fore_pitch, foot_pitch = 0, 0
            pose(label + "UpperArm", posed_shoulder, posed_elbow)
            pose(label + "Forearm", posed_elbow, posed_wrist)
            fist_pitch = fore_pitch - 16 * max(0, -stride) + 4 * max(0, stride)
            pose(label + "Hand", posed_wrist, posed_wrist + rx((0, -.035, -.11), fist_pitch))
            pose(label + "Thigh", posed_hip, posed_knee)
            pose(label + "Shin", posed_knee, posed_ankle)
            pose(label + "Foot", posed_ankle, posed_ankle + rx((0, -.18, -.05), foot_pitch))
        # 把明确的骨架空间姿态换算为局部通道；没有约束和驱动器，GLB 可直接采样。
        for bone in rig.pose.bones:
            if bone.parent:
                basis = rest[bone.name].inverted() @ rest[bone.parent.name] @ matrices[bone.parent.name].inverted() @ matrices[bone.name]
            else:
                basis = rest[bone.name].inverted() @ matrices[bone.name]
            bone.rotation_mode = "QUATERNION"
            bone.matrix_basis = basis
            for path in ("location", "rotation_quaternion", "scale"):
                bone.keyframe_insert(path, frame=frame, group=bone.name)
    # 制作容器固定 Blender 4.3，逐通道保持线性插值。
    action = rig.animation_data.action
    action.name = "PassengerStandRun"
    for curve in action.fcurves:
        for point in curve.keyframe_points:
            point.interpolation = "LINEAR"
    scene.frame_set(1)
    bpy.context.view_layer.update()
