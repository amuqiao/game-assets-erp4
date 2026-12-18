"""隔离执行单帧渲染与封存制作包。标准输出只写完整的 PNG 或 GLB。"""
from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path
import struct
import subprocess
import sys

MAX_GLB = 64 * 1024 * 1024
MAX_JSON = 4 * 1024 * 1024
MAX_RECIPE = 16 * 1024
MAX_PNG = 96 * 1024 * 1024
MAX_LOG = 64 * 1024
FIELDS = {"version", "purpose", "projection", "yaw_deg", "pitch_deg", "light", "width", "height", "transparent"}


def strict_object(pairs: list[tuple[str, object]]) -> dict[str, object]:
    value: dict[str, object] = {}
    for key, child in pairs:
        if key in value:
            raise ValueError("Duplicate JSON key")
        value[key] = child
    return value


def load_json(raw: bytes) -> object:
    return json.loads(raw.decode("utf-8"), object_pairs_hook=strict_object)


def validate_recipe(raw: bytes) -> dict[str, object]:
    if len(raw) > MAX_RECIPE:
        raise ValueError("Recipe exceeds byte limit")
    recipe = load_json(raw)
    if not isinstance(recipe, dict) or set(recipe) != FIELDS:
        raise ValueError("Unexpected recipe fields")
    if type(recipe["version"]) is not int or recipe["version"] != 1:
        raise ValueError("Unsupported recipe version")
    for field, choices in (("purpose", ("preview", "render")), ("projection", ("orthographic", "perspective")), ("light", ("studio", "daylight"))):
        if recipe[field] not in choices:
            raise ValueError("Unsupported recipe option")
    for field, limit in (("yaw_deg", 180), ("pitch_deg", 90)):
        value = recipe[field]
        if type(value) not in (float, int) or not math.isfinite(value) or abs(value) > limit:
            raise ValueError("Invalid camera angle")
    for field in ("width", "height"):
        value = recipe[field]
        if type(value) is not int or not 1 <= value <= 4096:
            raise ValueError("Invalid image dimensions")
    if type(recipe["transparent"]) is not bool:
        raise ValueError("Invalid transparency option")
    return recipe


def validate_glb(raw: bytes) -> None:
    if len(raw) < 28 or len(raw) > MAX_GLB:
        raise ValueError("Invalid GLB size")
    magic, version, total, size, kind = struct.unpack_from("<5I", raw)
    if (magic, version, total, kind) != (0x46546C67, 2, len(raw), 0x4E4F534A):
        raise ValueError("Invalid GLB header")
    if size == 0 or size > MAX_JSON or size % 4 or 28 + size > len(raw):
        raise ValueError("Invalid GLB JSON length")
    bin_size, bin_type = struct.unpack_from("<2I", raw, 20 + size)
    if bin_type != 0x004E4942 or bin_size % 4 or 28 + size + bin_size != len(raw):
        raise ValueError("Invalid GLB binary chunk")
    pending = [(load_json(raw[20:20 + size]), 0)]
    count = 0
    while pending:
        value, depth = pending.pop()
        count += 1
        if count > 65536 or depth > 64:
            raise ValueError("GLB JSON exceeds complexity limit")
        if isinstance(value, float) and not math.isfinite(value):
            raise ValueError("Nonfinite GLB value")
        if isinstance(value, dict):
            for key, child in value.items():
                if key == "uri" or (key in ("extensions", "extensionsUsed", "extensionsRequired") and child):
                    raise ValueError("GLB external resources and extensions are unsupported")
                pending.append((child, depth + 1))
        elif isinstance(value, list):
            if len(value) > 65536:
                raise ValueError("GLB array exceeds limit")
            pending.extend((child, depth + 1) for child in value)
        if len(pending) > 65536:
            raise ValueError("GLB JSON exceeds complexity limit")


def verify_package(package: Path, request: dict) -> dict:
    """在 Blender 导入任何制作脚本之前，核对只读目录的所有实际字节。"""
    if set(request) != {"operation", "game_id", "builder_id", "version", "source_sha256", "params"}:
        raise ValueError("Unexpected builder fields")
    if package.is_symlink() or not package.is_dir():
        raise ValueError("Builder unavailable")
    entries = []
    for file in sorted(package.iterdir()):
        if file.is_symlink() or not file.is_file() or not file.name.isascii():
            raise ValueError("Unexpected file")
        entries.append([file.name, file.stat().st_size, hashlib.sha256(file.read_bytes()).hexdigest()])
    digest = hashlib.sha256(json.dumps(entries, separators=(",", ":")).encode()).hexdigest()
    if digest != request["source_sha256"]:
        raise ValueError("Builder source mismatch")
    spec = load_json((package / "builder.json").read_bytes())
    if sorted(["builder.json", *spec["files"]]) != [row[0] for row in entries] or spec["entry"] != "entry.py":
        raise ValueError("Unexpected package contents")
    if type(request["version"]) is not int or any(request[k] != spec[k] for k in ("game_id", "builder_id", "version")):
        raise ValueError("Builder identity mismatch")
    op = request["operation"]
    params = request["params"]
    if op == "BUILD":
        if not isinstance(params, dict) or set(params) != set(spec["params"]):
            raise ValueError("Unexpected build parameters")
        for key, choices in spec["params"].items():
            if not (type(params[key]) is bool if choices == "boolean" else isinstance(choices, list) and params[key] in choices):
                raise ValueError("Invalid build parameter")
    elif not isinstance(op, str) or op not in spec["outputs"] or params != {}:
        raise ValueError("Unexpected operation")
    return spec


def run_package(request: dict, raw: bytes, work: Path) -> None:
    package = Path("/opt/erp4/package")
    spec = verify_package(package, request)
    op = request["operation"]
    model = work / "model.glb"
    if op != "BUILD" and spec["outputs"][op]["model"]:
        validate_glb(raw)
        model.write_bytes(raw)
    elif raw:
        raise ValueError("Unexpected model bytes")
    if op == "BUILD":
        (work / "params.json").write_text(json.dumps(request["params"]), encoding="utf-8")
        blender(package / "entry.py", op)
        if model.is_symlink() or not model.is_file() or model.stat().st_size > MAX_GLB:
            raise ValueError("Invalid model output")
        data = model.read_bytes()
        validate_glb(data)
        sys.stdout.buffer.write(data)
        return
    blender(package / "entry.py", op)
    send_png(work / "image.png", *spec["outputs"][op]["size"])


def launch() -> None:
    # 容器 PID1 的固定 timeout 同时覆盖这里的阻塞读取和 Blender 运行。
    line = sys.stdin.buffer.readline(MAX_RECIPE + 2)
    if not line.endswith(b"\n"):
        raise ValueError("Recipe line is missing or too long")
    if len(line) > MAX_RECIPE + 1:
        raise ValueError("Recipe exceeds byte limit")
    request = load_json(line[:-1])
    work = Path("/tmp/render")
    work.mkdir(mode=0o700)
    if isinstance(request, dict) and "operation" in request:
        run_package(request, sys.stdin.buffer.read(MAX_GLB + 1), work)
        return
    recipe = validate_recipe(line[:-1])
    raw = sys.stdin.buffer.read(MAX_GLB + 1)
    validate_glb(raw)
    model = work / "model.glb"
    config = work / "recipe.json"
    output = work / "image.png"
    model.write_bytes(raw)
    config.write_text(json.dumps(recipe), encoding="utf-8")
    blender(Path(__file__), "scene")
    send_png(output, recipe["width"], recipe["height"])


def blender(script: Path, arg: str) -> None:
    # 日志使用有上限的转发，持续排空管道，防止 Blender 阻塞或向 stdout 混入文字。
    process = subprocess.Popen([
        "/usr/bin/blender", "--background", "--factory-startup", "--disable-autoexec",
        "--threads", "2", "--python-exit-code", "1", "--python", str(script), "--", arg,
    ], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    assert process.stdout is not None
    left = MAX_LOG
    while block := process.stdout.read(8192):
        if left > 0:
            sys.stderr.buffer.write(block[:left])
            sys.stderr.buffer.flush()
            left -= min(left, len(block))
    if process.wait() != 0:
        raise RuntimeError("Blender failed")


def send_png(output: Path, width: int, height: int) -> None:
    if output.is_symlink() or not output.is_file():
        raise ValueError("Invalid image output")
    size = output.stat().st_size
    if not 24 <= size <= MAX_PNG:
        raise ValueError("PNG output exceeds size limit")
    with output.open("rb") as source:
        header = source.read(24)
        if header[:8] != b"\x89PNG\r\n\x1a\n" or header[12:16] != b"IHDR":
            raise ValueError("Invalid PNG output")
        if struct.unpack_from(">2I", header, 16) != (width, height):
            raise ValueError("PNG dimensions differ from recipe")
        sys.stdout.buffer.write(header)
        while block := source.read(65536):
            sys.stdout.buffer.write(block)
        sys.stdout.buffer.flush()


def render_scene() -> None:
    import bpy
    from mathutils import Vector

    recipe = validate_recipe(Path("/tmp/render/recipe.json").read_bytes())
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    bpy.ops.import_scene.gltf(filepath="/tmp/render/model.glb", import_pack_images=True)
    scene = bpy.context.scene
    for obj in list(scene.objects):
        if obj.type in {"CAMERA", "LIGHT"}:
            bpy.data.objects.remove(obj, do_unlink=True)
    meshes = [obj for obj in scene.objects if obj.type == "MESH" and not obj.hide_render]
    if not meshes:
        raise ValueError("Model contains no renderable meshes")
    bpy.context.view_layer.update()
    points = [obj.matrix_world @ Vector(corner) for obj in meshes for corner in obj.bound_box]
    if any(not math.isfinite(coordinate) for point in points for coordinate in point):
        raise ValueError("Nonfinite model bounds")
    lower = Vector(tuple(min(p[i] for p in points) for i in range(3)))
    upper = Vector(tuple(max(p[i] for p in points) for i in range(3)))
    center = (lower + upper) / 2
    extent = (upper - lower).length
    if extent <= 1e-8 or extent > 1e9:
        raise ValueError("Invalid model bounds")
    yaw, pitch = math.radians(recipe["yaw_deg"]), math.radians(recipe["pitch_deg"])
    direction = Vector((math.sin(yaw) * math.cos(pitch), -math.cos(yaw) * math.cos(pitch), math.sin(pitch)))
    rotation = direction.to_track_quat("Z", "Y")
    right, up = rotation @ Vector((1, 0, 0)), rotation @ Vector((0, 1, 0))
    local = [(point - center) for point in points]
    aspect = recipe["width"] / recipe["height"]
    camera_data = bpy.data.cameras.new("RenderCamera")
    camera_data.sensor_fit = "HORIZONTAL"
    camera = bpy.data.objects.new("RenderCamera", camera_data)
    scene.collection.objects.link(camera)
    camera.rotation_mode = "QUATERNION"
    camera.rotation_quaternion = rotation
    if recipe["projection"] == "orthographic":
        camera_data.type = "ORTHO"
        camera_data.ortho_scale = max(max(abs(v.dot(right)) for v in local) * 2,
                                      max(abs(v.dot(up)) for v in local) * 2 * aspect) * 1.15
        distance = extent * 2
    else:
        camera_data.type = "PERSP"
        camera_data.lens = 50
        tangent = camera_data.sensor_width / (2 * camera_data.lens)
        distance = max(max(abs(v.dot(right)) / tangent,
                           abs(v.dot(up)) * aspect / tangent) * 1.15 + v.dot(direction) for v in local)
    camera.location = center + direction * distance
    camera_data.clip_start = max(extent / 10000, 0.000001)
    camera_data.clip_end = max(distance + extent * 10, 1)
    scene.camera = camera
    for label, offset, power, size in (("Key", (-3, -4, 6), 700, 4), ("Fill", (4, -1, 3), 350, 5)):
        light = bpy.data.lights.new(label, "AREA")
        light.energy = power * extent * extent
        light.shape = "DISK"
        light.size = size * extent
        obj = bpy.data.objects.new(label, light)
        scene.collection.objects.link(obj)
        obj.location = center + Vector(offset) * extent
        obj.rotation_euler = (center - obj.location).to_track_quat("-Z", "Y").to_euler()
    scene.world = bpy.data.worlds.new("RenderWorld")
    scene.world.use_nodes = True
    background = scene.world.node_tree.nodes.get("Background")
    background.inputs["Color"].default_value = (0.78, 0.84, 1.0, 1) if recipe["light"] == "daylight" else (0.6, 0.6, 0.6, 1)
    background.inputs["Strength"].default_value = 0.45 if recipe["light"] == "daylight" else 0.25
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 24 if recipe["purpose"] == "preview" else 64
    # Debian arm64 的 Blender 未启用 OpenImageDenoise，固定采用原始 Cycles 采样。
    scene.cycles.use_denoising = False
    scene.render.resolution_x = recipe["width"]
    scene.render.resolution_y = recipe["height"]
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = recipe["transparent"]
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.filepath = "/tmp/render/image.png"
    scene.render.use_file_extension = True
    bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    try:
        if "--" in sys.argv and sys.argv[sys.argv.index("--") + 1:] == ["scene"]:
            render_scene()
        else:
            launch()
    except Exception as error:
        # 失败只报简短诊断，不回显不可信原件或配方。
        print(f"RENDER_FAILED {type(error).__name__}: {str(error)[:200]}", file=sys.stderr)
        raise SystemExit(1) from error
