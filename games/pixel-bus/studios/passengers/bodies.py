"""在正式默认款的只读副本上替换身体。所有候选共用原骨架、动作与烘焙器。"""
import math
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

sys.dont_write_bytecode = True
sys.path.insert(0, "/opt/erp4/package")
import bake
import rig


def mesh_object(points, edges, faces):
    mesh = bpy.data.meshes.new("Body")
    mesh.from_pydata(points, edges, faces)
    mesh.update()
    body = bpy.data.objects.new("Body", mesh)
    bpy.context.collection.objects.link(body)
    bpy.context.view_layer.objects.active = body
    body.select_set(True)
    return body


def skin_graph():
    # B 只给中心线和粗细。分叉处的面由 Blender Skin 生成。
    points, edges, radii = [], [], []

    def branch(parent, point, radius):
        i = len(points)
        if parent is not None:
            edges.append((parent, i))
        points.append(point)
        radii.append(radius)
        return i

    hips = branch(None, (0, 0, .397), .16)
    waist = branch(hips, (0, -.012, .516), .183)
    chest = branch(waist, (0, -.012, .634), .166)
    branch(chest, (0, 0, .818), .113)
    for side in (-1, 1):
        joint = chest
        for x, y, z, radius in [
            (.16, 0, .644, .095), (.248, .025, .62, .089), (.311, .032, .56, .08),
            (.361, .004, .497, .074), (.383, -.054, .454, .066),
            (.386, -.09, .422, .115), (.382, -.156, .398, .105), (.38, -.207, .377, .055),
        ]:
            joint = branch(joint, (side*x, y, z), radius)
        joint = hips
        for x, y, z, radius in [
            (.102, .006, .376, .098), (.113, -.012, .292, .092), (.126, .033, .219, .082),
            (.128, .045, .153, .099), (.128, .018, .075, .107),
            (.128, -.064, .071, .108), (.128, -.146, .073, .102), (.128, -.19, .08, .055),
        ]:
            joint = branch(joint, (side*x, y, z), radius)
    body = mesh_object(points, edges, [])
    skin = body.modifiers.new("Skin", "SKIN")
    skin.branch_smoothing = .6
    skin.use_smooth_shade = True
    for i, v in enumerate(body.data.skin_vertices[0].data):
        v.use_root = i == hips
        v.radius = (radii[i], radii[i])
    return body


def ring_cage():
    # C 肩口和两腿直接复用躯干边界。手臂截面跟随中心线转动，腕口至拳套无接缝。
    points, faces = [], []

    def point(x, y, z):
        points.append((x, y, z))
        return len(points)-1

    def bridge(a, b, skip=()):
        for i in range(len(a)):
            if i not in skip:
                j = (i+1) % len(a)
                faces.append((a[i], a[j], b[j], b[i]))

    def cap(loop, center):
        c = point(*center)
        for i in range(0, len(loop), 2):
            faces.append((loop[i-1], loop[i], loop[i+1], c))

    trunk = []
    for z, w, d in [(.365, .18, .12), (.41, .187, .158), (.518, .18, .157),
                    (.565, .18, .157), (.624, .168, .151), (.674, .155, .138),
                    (.716, .134, .121), (.764, .095, .087)]:
        row = [point(w*math.cos(i*math.pi/8), -.01+d*math.sin(i*math.pi/8), z) for i in range(16)]
        if trunk:
            bridge(trunk[-1], row, (14, 15, 0, 1, 6, 7, 8, 9) if 3 <= len(trunk) <= 6 else ())
        trunk.append(row)
    cap(trunk[-1], (0, 0, .79))
    crotch = [point(0, y, z) for y, z in [(.07, .29), (-.01, .304), (-.076, .315)]]
    arm = [
        (.184, .008, .644, .086), (.244, .026, .62, .078), (.311, .03, .559, .071),
        (.358, .005, .501, .065), (.378, -.039, .463, .058), (.382, -.058, .448, .063),
        (.385, -.079, .434, .088), (.385, -.121, .407, .095),
        (.384, -.162, .385, .076), (.384, -.184, .372, .044),
    ]
    for side in (-1, 1):
        def edge(row, col):
            return trunk[row][(col if side == 1 else 8-col) % 16]

        loop = ([edge(2, i-2) for i in range(4)] + [edge(2+i, 2) for i in range(4)] +
                [edge(6, 2-i) for i in range(4)] + [edge(6-i, -2) for i in range(4)])
        path = [Vector((.136, 0, .627))] + [Vector(p[:3]) for p in arm] + [Vector((.384, -.197, .366))]
        lateral = Vector((0, 1, 0))
        for k, (_, _, _, r) in enumerate(arm, 1):
            tangent = (path[k+1] - path[k-1]).normalized()
            up = tangent.cross(lateral).normalized()
            lateral = up.cross(tangent)
            row = []
            for i in range(16):
                t = (i-6)*math.pi/8
                p = path[k] + r*(math.cos(t)*lateral + math.sin(t)*up)
                # 手套内侧捏出一小片拇指，避免球形手掌。
                if k >= 7:
                    bulge = max(0, (path[k].x-p.x-.004)/r)**2
                    p += Vector((-.021, -.04, .011))*bulge
                row.append(point(side*p.x, p.y, p.z))
            bridge(loop, row)
            loop = row
        cap(loop, (side*path[-1].x, path[-1].y, path[-1].z))

        loop = [edge(0, i) for i in range(-4, 5)] + crotch
        # 腿逐渐收向踝部，鞋跟、鞋面和鞋尖共用截面，鞋尖稍向上翘。
        for x, y, z, w, d in [
            (.102, -.006, .276, .093, .094), (.12, .009, .242, .08, .08),
            (.128, .035, .209, .071, .073), (.128, .04, .189, .088, .086),
            (.128, .016, .159, .099, .118), (.128, -.023, .148, .1, .146),
            (.128, -.026, .099, .109, .172), (.128, -.026, .048, .105, .17),
            (.128, -.026, .03, .098, .159), (.128, -.026, .024, .102, .164),
            (.128, -.026, .007, .099, .16), (.128, -.026, 0, .088, .143),
        ]:
            row = []
            for i in range(12):
                t = (i-4)*math.pi/6
                def rounded(v):
                    return math.copysign(abs(v)**.8, v)
                dy = d*rounded(math.sin(t))
                row.append(point(side*(x+w*rounded(math.cos(t))), y+dy,
                                 z + (.015*max(0, -dy/.16)**4 if z < .05 else 0)))
            bridge(loop, row)
            loop = row
        cap(loop, (side*.128, -.025, 0))
    # 删掉肩口被挖去的点，控制网格也能直接继续编辑。
    used = sorted({i for f in faces for i in f})
    index = {old: new for new, old in enumerate(used)}
    return mesh_object([points[i] for i in used], [], [[index[i] for i in f] for f in faces])


def surface(body, levels):
    # 在 .blend 内保留可编辑的原始控制网格，不将它加入渲染场景。
    cage = body.data.copy()
    cage.name = "ControlCage"
    cage.use_fake_user = True
    sub = body.modifiers.new("Surface", "SUBSURF")
    sub.levels = levels
    for modifier in list(body.modifiers):
        bpy.ops.object.modifier_apply(modifier=modifier.name)
    mesh = bmesh.new()
    mesh.from_mesh(body.data)
    mesh.verts.ensure_lookup_table()
    bmesh.ops.delete(mesh, geom=[v for v in mesh.verts if not v.link_faces], context='VERTS')
    bmesh.ops.recalc_face_normals(mesh, faces=list(mesh.faces))
    if any(not e.is_manifold for e in mesh.edges) or len(mesh.verts)-len(mesh.edges)+len(mesh.faces) != 2:
        raise ValueError("Expected one closed body")
    for v in mesh.verts:
        v.co.z = max(0, v.co.z)
    for f in mesh.faces:
        f.smooth = True
    mesh.to_mesh(body.data)
    mesh.free()
    body.data.update()
    rig.skin(body, bpy.data.objects["PassengerRig"])


def verify_body(body):
    # 排除共享顶点的相邻面，检查未变形表面和全部采样姿势中的自身穿插。
    scene = bpy.context.scene
    for frame in [None, *range(scene.frame_end + 1)]:
        mesh = bmesh.new()
        if frame is None:
            mesh.from_mesh(body.data)
        else:
            scene.frame_set(frame)
            mesh.from_object(body, bpy.context.evaluated_depsgraph_get())
        mesh.faces.ensure_lookup_table()
        tree = BVHTree.FromBMesh(mesh)
        for a, b in tree.overlap(tree):
            if a < b and set(mesh.faces[a].verts).isdisjoint(mesh.faces[b].verts):
                raise ValueError(f"Self-intersection at frame {frame}: {a} and {b}")
        mesh.free()
    scene.frame_set(0)


def bake_body(folder):
    folder.mkdir()
    bpy.ops.wm.save_as_mainfile(filepath=str(folder/"source.blend"), compress=True)
    bpy.ops.export_scene.gltf(
        filepath=str(folder/"model.glb"), export_format="GLB", export_apply=True,
        export_skins=True, export_animations=True, export_animation_mode="SCENE",
        export_anim_scene_split_object=False, export_frame_range=True, export_force_sampling=True,
        export_optimize_animation_size=False, export_yup=True, export_cameras=False, export_lights=False,
    )
    for op in ("PORTRAIT", "DRIVE", "SHINE", "RUN"):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.context.scene.render.fps = 36
        bpy.ops.import_scene.gltf(filepath=str(folder/"model.glb"))
        if op == "PORTRAIT":
            scene = bake.studio(op)
            scene.render.filepath = str(folder/"portrait.png")
            bake.view(scene, 2.03, .983, -65, 0, -.128)
            bake.shot(scene, 26, (384, 384))
        else:
            bake.render(op, folder)
            (folder/"image.png").replace(folder/(op.lower()+".png"))
            (folder/"pose.png").unlink()


for name, build, levels in [("skin", skin_graph, 4), ("rings", ring_cage, 2)]:
    bpy.ops.wm.open_mainfile(filepath="/base.blend", load_ui=False, use_scripts=False)
    bpy.context.scene.frame_set(0)
    bpy.ops.object.select_all(action='DESELECT')
    bpy.data.objects.remove(bpy.data.objects["Body"], do_unlink=True)
    candidate = build()
    surface(candidate, levels)
    verify_body(candidate)
    bake_body(Path("/review")/name)
