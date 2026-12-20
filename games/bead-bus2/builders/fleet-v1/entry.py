"""首发车队制作包。只接收固定入口验证过的参数和三维原件。"""
import json
from pathlib import Path
import sys

import bpy

sys.path.insert(0, str(Path(__file__).parent))
work = Path("/tmp/render")
op = sys.argv[sys.argv.index("--") + 1]
bpy.ops.wm.read_factory_settings(use_empty=True)
if op == "BUILD":
    from coach import build

    build(json.loads((work / "params.json").read_bytes())["style"])
    bpy.ops.export_scene.gltf(
        filepath=str(work / "model.glb"), export_format="GLB", export_apply=True,
        export_animations=False, export_yup=True, export_cameras=False,
        export_lights=False, export_extras=True, export_original_specular=False,
    )
elif op in ("DRIVE", "PORTRAIT"):
    from bake import render

    bpy.ops.import_scene.gltf(filepath=str(work / "model.glb"))
    render(op, work)
else:
    raise ValueError("Unknown fleet operation")
