"""仅在工作台重烘头型试样，沿用已交付的骨架、站姿、耳朵和八步跑姿。"""
import sys
from pathlib import Path

import bpy
from mathutils import Vector

sys.dont_write_bytecode = True
sys.path.insert(0, "/opt/erp4/package")
import bake
import rig


def rounded_head():
    # 保持额头宽度和头底位置，倒角延展至侧面，再让顶面中心轻微拱起。
    old = bpy.data.objects["Head"]
    center = sum((Vector(p) for p in old.bound_box), Vector()) / 8
    size = old.dimensions.copy()
    bpy.data.objects.remove(old, do_unlink=True)
    bpy.ops.mesh.primitive_cube_add(size=1, location=center)
    head = bpy.context.object
    head.name = "Head"
    head.dimensions = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    bevel = head.modifiers.new("Round", "BEVEL")
    bevel.width = size.x * .178
    bevel.segments = 8
    bpy.ops.object.modifier_apply(modifier=bevel.name)
    grid = head.modifiers.new("Crown", "SUBSURF")
    grid.subdivision_type = "SIMPLE"
    grid.levels = 3
    bpy.ops.object.modifier_apply(modifier=grid.name)
    for vertex in head.data.vertices:
        x, y, z = (2 * v / s for v, s in zip(vertex.co, size))
        vertex.co.z += size.x * .042 * max(0, z)**2 * (1-x*x) * (1-y*y)
    for face in head.data.polygons:
        face.use_smooth = True
    rig.bind(head, bpy.data.objects["PassengerRig"], lambda i, v: {"Head": 1.0})
    return head


for skin in ("default", "kitten"):
    folder = Path("/review") / skin
    folder.mkdir()
    bpy.ops.wm.open_mainfile(filepath=f"/{skin}.blend", load_ui=False, use_scripts=False)
    bpy.context.scene.frame_set(0)
    cap = rounded_head()
    bpy.ops.wm.save_as_mainfile(filepath=str(folder / "source.blend"), compress=True)
    if skin == "kitten":
        bpy.context.view_layer.objects.active = cap
        cap.select_set(True)
        for side in ("L", "R"):
            bpy.data.objects["Ear" + side].select_set(True)
        bpy.ops.object.join()
        if any(obj.name.startswith("Ear") for obj in bpy.context.scene.objects):
            raise ValueError("Unjoined ears")
    bpy.ops.export_scene.gltf(
        filepath=str(folder / "model.glb"), export_format="GLB", export_apply=True,
        export_skins=True, export_animations=True, export_animation_mode="SCENE",
        export_anim_scene_split_object=False, export_frame_range=True, export_force_sampling=True,
        export_optimize_animation_size=False, export_yup=True, export_cameras=False, export_lights=False,
    )
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = 36
    bpy.ops.import_scene.gltf(filepath=str(folder / "model.glb"))
    scene = bake.studio("DRIVE")
    scene.render.filepath = str(folder / "pose.png")
    for name, power in (("Key", 240), ("Softbox", 360), ("Rim", 280)):
        lamp = bpy.data.objects[name].data
        lamp.energy = power
        lamp.size = 4.5
    sheet = bake.drive(scene)
    out = bpy.data.images.new("Sheet", sheet.shape[1], sheet.shape[0], alpha=True)
    out.pixels.foreach_set(sheet[::-1].ravel())
    out.filepath_raw = str(folder / "drive.png")
    out.file_format = "PNG"
    out.save()
    (folder / "pose.png").unlink()
