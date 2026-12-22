"""首页标题。正交摄影，材质、灯光和所有文字网格均留在原生场景。"""

import json
import sys
from pathlib import Path

import bpy

job = len(sys.argv[sys.argv.index("--") + 1:]) == 4
if not bpy.app.background or bpy.app.version != ((4, 3, 2) if job else (5, 2, 2)):
    raise RuntimeError("Unexpected Blender environment")
root = Path(sys.argv[sys.argv.index("--") + 1])
model = json.loads((root / "mesh.json").read_text())
width, height = map(int, sys.argv[sys.argv.index("--") + 2:][:2])
mint = job and sys.argv[-1] == "mint"
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene["title"] = model["text"]
scene["style"] = model["style"]
soft = model["style"] == "marshmallow"
candy = model["style"] == "candy"
scene.render.engine = "CYCLES"
scene.cycles.samples = min(24, 28_000_000 // (width * height)) if job else 18
scene.cycles.max_bounces = 3
scene.cycles.use_denoising = not job
scene.render.film_transparent = True
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGBA"
scene.render.resolution_x, scene.render.resolution_y = width, height
scene.render.resolution_percentage = 100
scene.view_settings.view_transform = "Khronos PBR Neutral"
scene.view_settings.look = "None"
scene.view_settings.exposure = -0.71
scene.world = bpy.data.worlds.new("晴空")
scene.world.use_nodes = True
sky = scene.world.node_tree.nodes.get("Background")
sky.inputs[0].default_value = (0.8, 0.9, 1, 1)
sky.inputs[1].default_value = 0.86


def rgb(hexcode):
    return tuple((int(hexcode[i : i + 2], 16) / 255) ** 2.2 for i in (0, 2, 4)) + (1,)


def paint(name, code, gloss):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.diffuse_color = rgb(code)
    shader = mat.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = mat.diffuse_color
    shader.inputs["Roughness"].default_value = gloss
    shader.inputs["Specular IOR Level"].default_value = 0.23 if soft else 0.39
    shader.inputs["Coat Weight"].default_value = 0.08 if soft else (0.37 if candy else 0.27)
    shader.inputs["Coat Roughness"].default_value = 0.105 if candy else 0.17
    return mat


if soft:
    colors_by_layer = {
        "peach": ("蜜桃牛奶", ("F68AAE", "FFBDCB", "FFE1CC"), 0.36),
        "cream": ("香草奶霜", ("EBC7E3", "FFF1E5", "FFF7E4"), 0.38),
        "berry": ("紫莓软边", ("49318B", "583C96", "7960B6"), 0.42),
    }
else:
    gloss = 0.175 if candy else 0.235
    colors_by_layer = {
        "gold": ("金橙", ("FB8014", "FFBD21", "FFE566"), gloss),
        "coral": ("珊瑚红", ("DC2519", "FF4430", "FF8849"), gloss),
    }

if mint:
    colors_by_layer = {
        "peach": ("薄荷", ("33C4B4", "92F4DA", "DCFFF2"), 0.36),
        "cream": ("柠檬", ("FFBC52", "FFE58C", "FFF9D8"), 0.38),
        "berry": ("蓝莓", ("234283", "2E629C", "4780BE"), 0.42),
    } if soft else {
        "gold": ("薄荷", ("14AEAA", "51EACC", "BAFFF0"), gloss),
        "coral": ("柠檬", ("FF9A27", "FFD36A", "FFF49F"), gloss),
    }

# 每层在自己的局部空间渐变，换字和分行不影响明暗过渡。
palette = {}
for name, (label, colors, roughness) in colors_by_layer.items():
    palette[name] = paint(label, colors[1], roughness)
    tree = palette[name].node_tree
    coords = tree.nodes.new("ShaderNodeTexCoord")
    xyz = tree.nodes.new("ShaderNodeSeparateXYZ")
    ramp = tree.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements.new(0.54)
    for stop, color in zip(ramp.color_ramp.elements, colors):
        stop.color = rgb(color)
    tree.links.new(coords.outputs["Generated"], xyz.inputs[0])
    tree.links.new(xyz.outputs["Y"], ramp.inputs[0])
    color = ramp.outputs[0]
    if not candy:
        # 字面与外圈的侧边压深，转折处保留同色倒角。
        side = tree.nodes.new("ShaderNodeValToRGB")
        low, high = side.color_ramp.elements
        low.position = 0.58
        high.position = 0.79
        low.color = {
            "peach": (0.89, 0.29, 0.51, 1),
            "cream": (0.65, 0.45, 0.84, 1),
            "berry": (0.41, 0.34, 0.60, 1),
        }[name] if soft else (0.73, 0.41, 0.33, 1)
        if mint:
            low.color = (0.32, 0.60, 0.78, 1)
        mix = tree.nodes.new("ShaderNodeMixRGB")
        mix.blend_type = "MULTIPLY"
        mix.inputs[0].default_value = 1.0
        tree.links.new(xyz.outputs["Z"], side.inputs[0])
        tree.links.new(color, mix.inputs[1])
        tree.links.new(side.outputs[0], mix.inputs[2])
        color = mix.outputs[0]
    tree.links.new(color, tree.nodes.get("Principled BSDF").inputs["Base Color"])

for part in model["parts"]:
    mesh = bpy.data.meshes.new(part["label"])
    mesh.from_pydata(
        [(x / 100, y / 100, z / 100) for x, y, z in part["points"]], [], part["faces"]
    )
    mesh.update()
    for face in mesh.polygons:
        face.use_smooth = True
    obj = bpy.data.objects.new(part["label"], mesh)
    scene.collection.objects.link(obj)
    mesh.materials.append(palette[part["color"]])
    obj["title"] = model["text"]


def lamp(point, power, size, color):
    bpy.ops.object.light_add(type="AREA", location=point)
    light = bpy.context.object
    light.rotation_euler = (-light.location).to_track_quat("-Z", "Y").to_euler()
    light.data.energy = power
    light.data.shape = "DISK"
    light.data.size = size
    light.data.color = color


# 按完整外轮廓取景，保留透明边距。
xmin, ymin, xmax, ymax = [v / 100 for v in model["bounds"]]
bpy.ops.object.camera_add(location=((xmin + xmax) / 2, (ymin + ymax) / 2, 10))
scene.camera = bpy.context.object
scene.camera.data.type = "ORTHO"
aspect = scene.render.resolution_x / scene.render.resolution_y
scene.camera.data.ortho_scale = max((xmax - xmin + 0.24) / min(aspect, 1), (ymax - ymin + 0.24) * max(aspect, 1))
lamp((-3, 5, 5), 710, 3.7, (1, 0.94, 0.83))
lamp((4, 1, 4), 245, 3, (0.76, 0.90, 1))
lamp((0, 3, -1), 400, 3, (1, 0.91, 0.66))
lamp((-1, 1.7, 3.8), 120, 2.2, (1, 1, 1))
strip = bpy.context.object.data
strip.shape = "RECTANGLE"
strip.size_y = 0.42
scene.render.filepath = str(root / "art/title.png")
bpy.ops.render.render(write_still=True)
scene.render.filepath = "//art/title.png"
if not job:
    bpy.ops.wm.save_as_mainfile(filepath=str(root / "scene.blend"), compress=True)
# 登记用 GLB 只保留核心材质。原生场景的高光参数在上一步封存。
for mat in palette.values():
    tree = mat.node_tree
    shader = tree.nodes.get("Principled BSDF")
    tree.links.remove(shader.inputs["Base Color"].links[0])
    shader.inputs["Coat Weight"].default_value = 0
    shader.inputs["Coat Roughness"].default_value = 0.03
    mat.node_tree.nodes.get("Principled BSDF").inputs[
        "Specular IOR Level"
    ].default_value = 0.5
bpy.ops.export_scene.gltf(
    filepath=str(root / "model.glb"),
    export_format="GLB",
    export_apply=True,
    export_animations=False,
    export_cameras=False,
    export_lights=False,
    export_extras=True,
    **({} if job else {"export_original_specular": False}),
)
