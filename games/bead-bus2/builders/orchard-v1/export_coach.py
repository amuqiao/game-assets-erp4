"""受控小巴构建入口，生成自包含 GLB 供平台量测和后续渲染。"""

from pathlib import Path

import bpy

from coach import make_coach


def build(params, output):
    if not isinstance(params, dict) or set(params) != {"paint", "luggage"}:
        raise ValueError("Expected paint and luggage parameters")
    if params["paint"] not in ("CORAL", "TEAL") or type(params["luggage"]) is not bool:
        raise ValueError("Invalid coach parameters")
    if not isinstance(output, Path) or output.suffix != ".glb":
        raise ValueError("Expected a GLB output path")
    if not output.parent.is_dir() or output.exists():
        raise ValueError("GLB output must be a new file in an existing directory")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    root = make_coach(**params)
    bpy.context.view_layer.update()
    bpy.ops.object.select_all(action="DESELECT")
    for obj in [root, *root.children_recursive]:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = root
    # 核心 glTF 材质不包含 Coat、IOR 和超范围自发光。原版节点在渲染时按封存源码恢复。
    changed = []
    links = []
    for material in bpy.data.materials:
        if not material.use_nodes:
            continue
        shader = material.node_tree.nodes.get("Principled BSDF")
        if shader is not None:
            # 核心 glTF 只支持基础色。解绑程序渐变，保留玻璃自身的深青底色。
            color = shader.inputs["Base Color"]
            for link in list(color.links):
                links.append((material.node_tree, link.from_socket, color))
                material.node_tree.links.remove(link)
            # 保留无自发光材质的零强度。仅将超范围的车灯限制到 glTF 核心范围。
            emission = min(shader.inputs["Emission Strength"].default_value, 1.0)
            for name, value in (("Coat Weight", 0.0), ("Coat Roughness", 0.03),
                                ("IOR", 1.5), ("Emission Strength", emission)):
                socket = shader.inputs[name]
                changed.append((socket, socket.default_value))
                socket.default_value = value
    try:
        bpy.ops.export_scene.gltf(
            filepath=str(output),
            export_format="GLB",
            use_selection=True,
            export_apply=True,
            export_animations=False,
            export_extras=True,
            export_yup=True,
            export_cameras=False,
            export_lights=False,
            export_original_specular=False,
        )
    finally:
        for tree, source, target in links:
            tree.links.new(source, target)
        for socket, value in changed:
            socket.default_value = value
    if not output.is_file() or output.stat().st_size == 0:
        raise RuntimeError("Blender did not produce a model")
    return root
