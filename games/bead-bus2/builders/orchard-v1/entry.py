"""镜像固定入口已核对包和输入。每次只执行一个制作步骤。"""
import json
from pathlib import Path
import runpy
import sys

source = Path(__file__).parent
sys.path.insert(0, str(source))
work = Path("/tmp/render")
operation = sys.argv[sys.argv.index("--") + 1]
if operation == "BUILD":
    from export_coach import build

    build(json.loads((work / "params.json").read_bytes()), work / "model.glb")
elif operation == "STATION":
    sys.argv[-1] = str(work)
    runpy.run_path(str(source / "scene.py"), run_name="__main__")
    (work / "station.png").rename(work / "image.png")
elif operation == "ICONS":
    sys.argv[-1] = str(work / "image.png")
    runpy.run_path(str(source / "icons.py"), run_name="__main__")
else:
    raise ValueError("Unknown production operation")
