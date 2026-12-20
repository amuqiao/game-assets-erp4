"""方块乘客制作入口，交付真实骨架、蒙皮与统一站跑动画。"""
from pathlib import Path
import sys

import bpy

sys.dont_write_bytecode = True

sys.path.insert(0, str(Path(__file__).parent))
work = Path("/tmp/render")
op = sys.argv[sys.argv.index("--") + 1]
bpy.ops.wm.read_factory_settings(use_empty=True)
if op == "BUILD":
    from rig import build

    build()
    bpy.ops.export_scene.gltf(
        filepath=str(work / "model.glb"), export_format="GLB", export_apply=True,
        export_skins=True, export_animations=True, export_animation_mode="SCENE", export_anim_scene_split_object=False, export_frame_range=True,
        export_force_sampling=True, export_optimize_animation_size=False, export_yup=True, export_cameras=False,
        export_lights=False, export_extras=True, export_original_specular=False,
    )
else:
    from bake import render

    bpy.context.scene.render.fps = 36
    bpy.ops.import_scene.gltf(filepath=str(work / "model.glb"))
    render(op, work)
