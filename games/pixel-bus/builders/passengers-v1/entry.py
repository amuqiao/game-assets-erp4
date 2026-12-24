"""乘客受信制作包。封存前组装来源，运行时只读取包内的完整快照。"""
from pathlib import Path
import json
import shutil
import sys

PACKAGE = Path(__file__).parent


def assemble():
    # 原始配方只在工作台与基础乘客包中维护，生成副本随封存清单核验。
    builders = PACKAGE.parent
    studio = builders.parent / "studios" / "passengers"
    for name in ("bake.py", "rig.py", "sculpt.py", "glint.py"):
        shutil.copyfile(builders / "passenger-gloss" / name, PACKAGE / name)
    shutil.copyfile(studio / "clay.py", PACKAGE / "clay.py")
    shutil.copyfile(studio / "skins" / "kitten.json", PACKAGE / "profile.json")


def execute():
    import bpy
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(PACKAGE))
    import bake
    import clay

    work = Path("/tmp/render")
    op = sys.argv[sys.argv.index("--") + 1]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if op == "BUILD":
        style = json.loads((work / "params.json").read_text())["style"]
        if style not in ("default", "kitten"):
            raise ValueError("Unknown passenger style")
        clay.build_base()
        if style == "kitten":
            clay.add_ears(json.loads((PACKAGE / "profile.json").read_text())["ears"])
        clay.export(work)
    elif op in ("DRIVE", "SHINE", "PORTRAIT"):
        bpy.context.scene.render.fps = 36
        bpy.ops.import_scene.gltf(filepath=str(work / "model.glb"))
        if op == "PORTRAIT":
            scene = bake.studio(op)
            scene.render.filepath = str(work / "image.png")
            bake.view(scene, 2.03, .983, -65, 0, -.128)
            bake.shot(scene, 26, (384, 384))
        else:
            bake.render(op, work)
    else:
        raise ValueError("Unknown passenger operation")


if __name__ == "__main__":
    if sys.argv[1:] == ["--assemble"]:
        assemble()
    else:
        execute()
