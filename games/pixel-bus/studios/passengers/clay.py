"""工作台离线试制。先保存带动作的无装饰白模，再从同一份母版派生皮肤。"""
import json
import math
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix

sys.dont_write_bytecode = True
sys.path.insert(0, "/opt/erp4/package")
import bake
import rig
import sculpt
from sculpt import ell, smooth, stroke

ROOT = Path("/review")
HEAD = (1.0, 0.88, 0.85)  # 宽、深、高
BASE_Z = 0.74
FORWARD = 0.01


def chains(side):
    return {
        "arm": ((side*.16, .0, .644), (side*.307, .027, .557), (side*.382, -.049, .456)),
        "leg": ((side*.091, .006, .408), (side*.113, -.008, .292), (side*.128, .043, .154)),
    }


def body_field(x, y, z):
    # 封存制作包的采样器把纵轴除以 1.1。这里直接用骨架的坐标。
    x, z = np.abs(x), z*1.10
    # 从斜肩收至腰，再接髋部。正面的弧线由整个胸腹截面形成。
    trunk = ell(x, y+.012, z-.554, .176, .151, .242, 2.28)
    trunk = smooth(trunk, ell(x, y+.008, z-.398, .176, .153, .134, 2.25), .058)
    # 上臂到手腕逐渐变细，拳套宽于腕口。拇指朝内。
    shoulder, elbow, wrist = chains(1)["arm"]
    arm = stroke(x, y, z, [(*shoulder,.082), (.242,.021,.617,.075), (*elbow,.068),
                           (.351,.004,.504,.064), (*wrist,.058)], .018)
    palm = ell(x-.384, y+.106, z-.416, .083, .094, .086, 2.48)
    thumb = ell(x-.333, y+.169, z-.426, .039, .045, .051)
    arm = smooth(arm, smooth(palm, thumb, .017), .026)
    body = smooth(trunk, arm, .046)

    hip, knee, ankle = chains(1)["leg"]
    leg = stroke(x, y, z, [(*hip,.095), (*knee,.079), (*ankle,.069)], .021)
    # 脚踝落在鞋跟前。鞋面盖住脚背，底边和上翘的鞋尖同属一张皮。
    u, v = x-ankle[0], y-ankle[1]
    heel = ell(u, v, z-.112, .091, .091, .110, 2.7)
    vamp = ell(u, v+.061, z-.085, .096, .125, .108, 2.48)
    toe = ell(u, v+.133, z-.067, .099, .089, .086, 2.48)
    shoe = smooth(smooth(heel, vamp, .030), toe, .028)
    floor = z-.017*np.maximum(0, (-v-.14)/.085)**2
    shoe += .004*np.exp(-((floor-.029)/.006)**2)
    shoe = -smooth(-shoe, floor, .018)
    return smooth(body, smooth(leg, shoe, .018), .039)


def build_mesh():
    body = sculpt.shell()
    bpy.ops.mesh.primitive_cube_add(location=(0, -FORWARD, BASE_Z+HEAD[2]/2))
    head = bpy.context.object
    head.name = "Head"
    head.scale = [d/2 for d in HEAD]
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    bevel = head.modifiers.new("Corners", "BEVEL")
    bevel.width, bevel.segments, bevel.harden_normals = .103, 10, True
    head.modifiers.new("Weighted", "WEIGHTED_NORMAL").keep_sharp = True
    for obj in (head, body):
        for face in obj.data.polygons:
            face.use_smooth = True


def posture(t, mode, sole):
    # 关卡只从肩、髋摆动。每条肢体共用一个变换，肘膝保持绑定时的自然弧度。
    running = mode == "run"
    phase = math.tau*t
    stride = math.cos(phase) if running else 0
    swing = math.cos(phase - math.pi/12) if running else 0
    spread, sweep = (31, 7) if running else (26, 2)
    motion = {name: Matrix.Identity(4) for name in ("Hips", "Spine", "Head")}
    ground = []
    for side, label in [(-1, "L"), (1, "R")]:
        joints = chains(side)
        shoulder, hip = joints["arm"][0], joints["leg"][0]
        # 外展后沿水平弧线前后扫，俯视时手套保持在方块头两侧。
        arm = rig.pivot(shoulder, rig.rotate("Z", side*sweep + 17*swing) @ rig.rotate("Y", -side*spread))
        leg = rig.pivot(hip, rig.rotate("X", -side*29*stride))
        for part in ("UpperArm", "Forearm", "Hand"):
            motion[label+part] = arm
        for part in ("Thigh", "Shin", "Foot"):
            motion[label+part] = leg
        if running:
            row = np.asarray(leg)[2]
            ground.append(float((sole @ row[:3]).min() + row[3]))
    if running:
        # 脚底最低点随整腿旋转，交错时着地，迈开时轻轻腾空。
        lift = Matrix.Translation((0, 0, .038*stride**2 - min(ground)))
        motion = {name: lift @ matrix for name, matrix in motion.items()}
    motion["Root"] = Matrix.Identity(4)
    return motion


def sprint():
    # 另存一个悬空的展图姿势，站姿和关卡循环仍占用原来的 0 到 25 帧。
    scene = bpy.context.scene
    armature = bpy.data.objects["PassengerRig"]
    rotate, pivot = rig.rotate, rig.pivot
    shift = Matrix.Translation((0, .115, .065))
    spine = shift @ pivot((0,0,.405), rotate("Z", -6) @ rotate("X", 20))
    head = spine @ pivot((0,0,.74), rotate("Z", -23) @ rotate("X", -8) @ rotate("Y", 6))
    frames = {"Root": Matrix.Identity(4), "Hips": shift, "Spine": spine, "Head": head}
    # 近侧腿前伸亮出鞋底，同侧手后摆。远侧腿收向后方，手套提至胸前。
    for side, name in [(-1,"L"), (1,"R")]:
        if side < 0:
            upper, lower, hand = 86, 67, 55
            thigh, shin, boot = -65, -42, -34
        else:
            upper, lower, hand = -31, -67, -70
            thigh, shin, boot = 43, 86, 64
        shoulder, elbow, wrist = chains(side)["arm"]
        hip, knee, ankle = chains(side)["leg"]
        a = spine @ pivot(shoulder, rotate("X",upper) @ rotate("Y", side*(12 if side<0 else 25)))
        b = a @ pivot(elbow, rotate("X", lower-upper))
        f = shift @ pivot(hip, rotate("X", thigh))
        g = f @ pivot(knee, rotate("X", shin-thigh))
        frames[name+"UpperArm"] = a
        frames[name+"Forearm"] = b
        frames[name+"Hand"] = b @ pivot(wrist, rotate("X", hand-lower))
        frames[name+"Thigh"] = f
        frames[name+"Shin"] = g
        frames[name+"Foot"] = g @ pivot(ankle, rotate("X", boot-shin))
    scene.frame_end = 26
    scene.timeline_markers.new("冲刺展姿", frame=26)
    for bone in armature.pose.bones:
        rest = bone.bone.matrix_local
        parent = frames[bone.parent.name] if bone.parent else Matrix.Identity(4)
        bone.matrix_basis = rest.inverted() @ parent.inverted() @ frames[bone.name] @ rest
        for prop in ("location", "rotation_quaternion", "scale"):
            bone.keyframe_insert(data_path=prop, frame=26, group=bone.name)
    scene.frame_set(0)


def add_ears(spec):
    # 耳根埋进后半部，宽弧耳尖过渡到厚耳缘，内圈收成浅耳窝。
    outline = [(-.52,-.22), (-.53,.26), (-.32,.70), (-.04,.96), (.17,1.03),
               (.36,.94), (.49,.65), (.54,.21), (.47,-.26), (-.22,-.29)]
    rings = [(.49,.49), (.87,.38), (1,.04), (.94,-.33), (.77,-.49),
             (.55,-.43), (.42,-.26), (.22,-.21)]
    for side, name in [(-1, "L"), (1, "R")]:
        verts, faces = [], []
        n = len(outline)
        for scale, depth in rings:
            for u, h in outline:
                t = (h-.34)*scale+.34
                x = spec["spacing"]/2 + u*scale*spec["width"] + t*spec["tilt"]
                verts.append((side*x, -spec["forward"]+depth*spec["depth"], BASE_Z+HEAD[2]+t*spec["height"]))
        for j in range(len(rings)-1):
            for i in range(n):
                a, b = n*j+i, n*j+(i+1)%n
                faces.append((a,b,b+n,a+n))
        faces += [tuple(reversed(range(n))), tuple(range(len(verts)-n, len(verts)))]
        mesh = bpy.data.meshes.new("Ear"+name)
        mesh.from_pydata(verts, [], faces)
        mesh.update()
        ear = bpy.data.objects.new("Ear"+name, mesh)
        bpy.context.collection.objects.link(ear)
        bpy.context.view_layer.objects.active = ear
        bpy.ops.object.select_all(action="DESELECT")
        ear.select_set(True)
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.mesh.normals_make_consistent(inside=False)
        bpy.ops.object.mode_set(mode="OBJECT")
        sub = ear.modifiers.new("Round", "SUBSURF")
        sub.levels = 3
        bpy.ops.object.modifier_apply(modifier=sub.name)
        for face in ear.data.polygons:
            face.use_smooth = True
        rig.bind(ear, bpy.data.objects["PassengerRig"], lambda i,v: {"Head": 1.0})


def export(folder):
    bpy.ops.wm.save_as_mainfile(filepath=str(folder/"source.blend"), compress=True)
    # 编辑原件保留独立耳朵。只在导出副本里合到头部，遮挡、蒙皮和烘焙始终按同一颗头处理。
    bpy.ops.object.select_all(action="DESELECT")
    for obj in bpy.context.scene.objects:
        if obj.name.startswith("Ear"):
            obj.select_set(True)
    if bpy.context.selected_objects:
        head = bpy.data.objects["Head"]
        bpy.context.view_layer.objects.active = head
        head.select_set(True)
        bpy.ops.object.join()
    bpy.ops.export_scene.gltf(
        filepath=str(folder/"model.glb"), export_format="GLB", export_apply=True,
        export_skins=True, export_animations=True, export_animation_mode="SCENE",
        export_anim_scene_split_object=False, export_frame_range=True, export_force_sampling=True,
        export_optimize_animation_size=False, export_yup=True, export_cameras=False, export_lights=False,
    )


def render(folder):
    for op, name in [("DRIVE","drive"), ("SHINE","shine"), ("PORTRAIT","portrait"), ("RUN","run")]:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.context.scene.render.fps = 36
        bpy.ops.import_scene.gltf(filepath=str(folder/"model.glb"))
        if op == "PORTRAIT":
            scene = bake.studio(op)
            scene.render.filepath = str(folder/"portrait.png")
            bake.view(scene, 2.03, .983, -65, 0, -.128)
            bake.shot(scene, 26, (384,384))
        else:
            bake.render(op, folder)
            (folder/"image.png").replace(folder/(name+".png"))
            (folder/"pose.png").unlink()


def build_base():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sculpt.form = body_field
    sculpt.build = build_mesh
    rig.rest_chains = chains
    rig.posture = posture
    rig.build()
    sprint()


def build_studio():
    new_base = not (ROOT/"source.blend").exists()
    if new_base:
        build_base()
        export(ROOT)
    variant = ROOT/"variant"
    skin = json.loads(Path("/skin.json").read_text())
    variant.mkdir()
    bpy.ops.wm.open_mainfile(filepath=str(ROOT/"source.blend"))
    add_ears(skin["ears"])
    export(variant)
    if new_base:
        render(ROOT)
    render(variant)

if __name__ == "__main__":
    build_studio()
