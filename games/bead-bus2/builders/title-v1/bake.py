"""只在已封装镜像中运行。标准输出只承载完整 GLB 和紧随其后的透明 PNG。"""
import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

package = Path("/opt/erp4/package")
spec = json.loads((package / "builder.json").read_bytes())
request = json.loads(sys.stdin.buffer.read(2048))
args = request.pop("params")
if request != {
    "operation": "TITLE",
    "game_id": spec["game_id"],
    "builder_id": spec["builder_id"],
    "version": spec["version"],
    "source_sha256": Path("/opt/erp4/source").read_text().strip(),
}:
    raise ValueError("Unexpected bake identity")
if set(args) != {"text", "style", "palette", "width", "height"} or not (
    re.fullmatch(r"[一-鿿]{2,10}", args["text"])
    and args["style"] in spec["params"]["style"]
    and args["palette"] in spec["params"]["palette"]
    and all(type(args[k]) is int and 64 <= args[k] <= 2048 for k in ("width", "height"))
):
    raise ValueError("Invalid title parameters")
font = Path("/opt/erp4/ZCOOLKuaiLe-Regular.ttf")
if hashlib.sha256(font.read_bytes()).hexdigest() != spec["font_sha256"]:
    raise ValueError("Unexpected title font")
root = Path("/tmp")
(root / "art").mkdir()
env = {**os.environ, "PYTHONPATH": "/opt/erp4/deps"}
subprocess.run([sys.executable, package / "shape.py", args["text"], args["style"], font, root],
               check=True, stdout=sys.stderr, env=env)
subprocess.run(["/usr/bin/blender", "-b", "--factory-startup", "--disable-autoexec", "-t", "2",
                "--python-exit-code", "1", "-P", package / "entry.py", "--", root,
                str(args["width"]), str(args["height"]), args["palette"]],
               check=True, stdout=sys.stderr)
subprocess.run([sys.executable, package / "finish.py", root / "art/title.png"],
               check=True, stdout=sys.stderr, env=env)
for name in ("model.glb", "art/title.png"):
    sys.stdout.buffer.write((root / name).read_bytes())
