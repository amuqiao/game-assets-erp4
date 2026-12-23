"""美术制作机离线入口。原生场景保留完整材质；GLB 供素材库使用。"""

import importlib
import sys
from pathlib import Path

import bpy

if not bpy.app.background or bpy.app.version != (5, 2, 2):
    raise RuntimeError("Expected Blender 5.2.2 in background mode")
theme, dest = sys.argv[sys.argv.index("--") + 1 :]
root = Path(dest)
sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).parent))
bpy.ops.wm.read_factory_settings(use_empty=True)
import studio

if theme not in studio.SPEC["themes"]:
    raise ValueError("Unknown frame theme")
studio.start()
importlib.import_module(theme).build()
scene = bpy.context.scene
scene.render.filepath = str(root / "art/border.png")
bpy.ops.render.render(write_still=True)
scene.render.filepath = "//art/border.png"
scene["theme"] = theme
bpy.ops.wm.save_as_mainfile(filepath=str(root / "scene.blend"), compress=True)

# ERP4 模型原件限核心 glTF 材质。仅在导出副本移除需要扩展的清漆与超亮自发光。
for material in bpy.data.materials:
    if material.node_tree:
        shader = material.node_tree.nodes.get("Principled BSDF")
        if shader:
            shader.inputs["Coat Weight"].default_value = 0
            port = shader.inputs["Emission Strength"]
            port.default_value = min(1, port.default_value)
for obj in scene.objects:
    if obj.type == "MESH":
        obj["theme"] = theme
        break
bpy.ops.export_scene.gltf(
    filepath=str(root / "model.glb"),
    export_format="GLB",
    export_apply=True,
    export_animations=False,
    export_yup=True,
    export_cameras=False,
    export_lights=False,
    export_extras=True,
    export_original_specular=False,
)
