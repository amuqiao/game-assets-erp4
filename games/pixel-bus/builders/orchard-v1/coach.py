"""原创微缩巴士视觉稿模型，局部 +X 向前，-Y 为车门侧。"""

import math

import bpy
from mathutils import Vector


def _materials(root, paint):
    def mat(name, color, rough=0.35, metal=0):
        m = bpy.data.materials.new("Coach_" + name)
        m.diffuse_color = (*color, 1)
        m.use_nodes = True
        p = m.node_tree.nodes.get("Principled BSDF")
        p.inputs["Base Color"].default_value = (*color, 1)
        p.inputs["Roughness"].default_value = rough
        p.inputs["Metallic"].default_value = metal
        if name in ["Coral_enamel", "Warm_ivory"]:
            p.inputs["Coat Weight"].default_value = 0.35
            p.inputs["Coat Roughness"].default_value = 0.22
        return m

    red = mat("Coral_enamel", (0.76, 0.072, 0.038) if paint == "CORAL" else (0.018, 0.25, 0.25), 0.28, 0.12)
    cream = mat("Warm_ivory", (0.91, 0.80, 0.59), 0.3, 0.06)
    glass = mat("Deep_teal_glass", (0.033, 0.125, 0.157), 0.17, 0.04)
    # 连续的天空和云层映在所有窗上，保留深色下缘与玻璃厚度。
    n = glass.node_tree.nodes
    l = glass.node_tree.links
    p = n.get("Principled BSDF")
    p.inputs["Coat Weight"].default_value = 0.82
    p.inputs["Coat Roughness"].default_value = 0.11
    p.inputs["IOR"].default_value = 1.48
    coords = n.new("ShaderNodeTexCoord")
    coords.object = root
    separate = n.new("ShaderNodeSeparateXYZ")
    l.new(coords.outputs["Object"], separate.inputs[0])
    height = n.new("ShaderNodeMapRange")
    height.inputs["From Min"].default_value = 1.43
    height.inputs["From Max"].default_value = 2.15
    l.new(separate.outputs["Z"], height.inputs["Value"])
    sky = n.new("ShaderNodeValToRGB")
    sky.color_ramp.elements[0].position = 0.12
    sky.color_ramp.elements[0].color = (0.014, 0.053, 0.067, 1)
    sky.color_ramp.elements[1].position = 0.98
    sky.color_ramp.elements[1].color = (0.15, 0.39, 0.48, 1)
    mid = sky.color_ramp.elements.new(0.57)
    mid.color = (0.035, 0.18, 0.24, 1)
    l.new(height.outputs["Result"], sky.inputs[0])
    noise = n.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 1.32
    noise.inputs["Detail"].default_value = 1.5
    noise.inputs["Roughness"].default_value = 0.42
    l.new(coords.outputs["Object"], noise.inputs["Vector"])
    cloud = n.new("ShaderNodeValToRGB")
    cloud.color_ramp.elements[0].position = 0.52
    cloud.color_ramp.elements[0].color = (0, 0, 0, 1)
    cloud.color_ramp.elements[1].position = 0.72
    cloud.color_ramp.elements[1].color = (0.72, 0.72, 0.72, 1)
    l.new(noise.outputs["Fac"], cloud.inputs[0])
    mask = n.new("ShaderNodeMath")
    mask.operation = "MULTIPLY"
    l.new(cloud.outputs["Color"], mask.inputs[0])
    l.new(height.outputs["Result"], mask.inputs[1])
    mix = n.new("ShaderNodeMixRGB")
    l.new(mask.outputs[0], mix.inputs[0])
    l.new(sky.outputs[0], mix.inputs[1])
    mix.inputs[2].default_value = (0.57, 0.71, 0.69, 1)
    l.new(mix.outputs[0], p.inputs["Base Color"])
    reflection2 = mat("Bright_glass_reflection", (0.60, 0.75, 0.70), 0.2, 0.18)
    rubber = mat("Rubber", (0.026, 0.032, 0.032), 0.76)
    seal = mat("Window_gasket", (0.045, 0.068, 0.066), 0.56)
    chrome = mat("Satin_chrome", (0.65, 0.69, 0.61), 0.28, 0.8)
    gold = mat("Brass", (0.60, 0.36, 0.13), 0.29, 0.72)
    lamp = mat("Headlight", (1, 0.81, 0.44), 0.22, 0.1)
    lamp.node_tree.nodes.get("Principled BSDF").inputs["Emission Color"].default_value = (
        1,
        0.62,
        0.25,
        1,
    )
    lamp.node_tree.nodes.get("Principled BSDF").inputs["Emission Strength"].default_value = 1.5
    tail = mat("Red_light", (0.63, 0.022, 0.012), 0.22, 0.1)
    leather = mat("Luggage_leather", (0.41, 0.18, 0.062), 0.57)
    green = mat("Luggage_sage", (0.22, 0.34, 0.21), 0.56)
    straps = mat("Leather_straps", (0.13, 0.071, 0.032), 0.58)
    enamel = mat("Enamel", (0.017, 0.142, 0.143), 0.26, 0.19)
    return dict(red=red, cream=cream, glass=glass, reflection2=reflection2, rubber=rubber, seal=seal, chrome=chrome, gold=gold, lamp=lamp, tail=tail, leather=leather, green=green, straps=straps, enamel=enamel)


def make_coach(paint="CORAL", luggage=True):
    if paint not in ("CORAL", "TEAL") or type(luggage) is not bool:
        raise ValueError("Invalid coach parameters")
    root = bpy.data.objects.new("Coach_Visual", None)
    bpy.context.collection.objects.link(root)
    root["paint"] = paint
    root["luggage"] = luggage
    materials = _materials(root, paint)
    red = materials["red"]
    cream = materials["cream"]
    glass = materials["glass"]
    reflection2 = materials["reflection2"]
    rubber = materials["rubber"]
    seal = materials["seal"]
    chrome = materials["chrome"]
    gold = materials["gold"]
    lamp = materials["lamp"]
    tail = materials["tail"]
    leather = materials["leather"]
    green = materials["green"]
    straps = materials["straps"]
    enamel = materials["enamel"]

    def attach(o, material):
        o.parent = root
        if material:
            o.data.materials.append(material)
        return o

    def rounded_panel(name, loc, dims, material, radius):
        # 薄片使用独立圆角轮廓，避免倒角被玻璃厚度截断。
        axis = min(range(3), key=lambda i: dims[i])
        uv = [i for i in range(3) if i != axis]
        w, h = dims[uv[0]], dims[uv[1]]
        r = min(radius, w / 2, h / 2)
        points = []
        for cx, cy, angle in [
            (w / 2 - r, h / 2 - r, 0),
            (-w / 2 + r, h / 2 - r, 90),
            (-w / 2 + r, -h / 2 + r, 180),
            (w / 2 - r, -h / 2 + r, 270),
        ]:
            for j in range(7):
                a = math.radians(angle + j * 15)
                points.append((cx + r * math.cos(a), cy + r * math.sin(a)))
        verts = []
        for depth in [-dims[axis] / 2, dims[axis] / 2]:
            for a, b in points:
                v = list(loc)
                v[axis] += depth
                v[uv[0]] += a
                v[uv[1]] += b
                verts.append(v)
        count = len(points)
        faces = [tuple(reversed(range(count))), tuple(range(count, count * 2))]
        faces += [(i, (i + 1) % count, (i + 1) % count + count, i + count) for i in range(count)]
        mesh = bpy.data.meshes.new("Coach_" + name)
        mesh.from_pydata(verts, [], faces)
        mesh.update()
        o = bpy.data.objects.new("Coach_" + name, mesh)
        bpy.context.collection.objects.link(o)
        bpy.context.view_layer.objects.active = o
        o.select_set(True)
        # 统一法线使前窗与侧窗的反光一致。
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.mesh.normals_make_consistent(inside=False)
        bpy.ops.object.mode_set(mode="OBJECT")
        o.select_set(False)
        b = o.modifiers.new("Polished perimeter", "BEVEL")
        b.width = min(0.006, dims[axis] * 0.2)
        b.segments = 2
        o.modifiers.new("Surface normals", "WEIGHTED_NORMAL")
        return attach(o, material)

    def cube(name, loc, dims, material, bevel=0.05):
        if min(dims) < 0.06 and bevel > min(dims) * 0.5:
            return rounded_panel(name, loc, dims, material, bevel)
        bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
        o = bpy.context.object
        o.name = "Coach_" + name
        o.dimensions = dims
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        if bevel:
            b = o.modifiers.new("Soft manufactured edge", "BEVEL")
            b.width = bevel
            b.segments = 5
            b.affect = "EDGES"
            o.modifiers.new("Weighted corner normals", "WEIGHTED_NORMAL")
        for p in o.data.polygons:
            p.use_smooth = True
        return attach(o, material)

    def cyl(name, loc, radius, depth, material, axis="Y"):
        bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=radius, depth=depth, location=loc)
        o = bpy.context.object
        o.name = "Coach_" + name
        if axis == "Y":
            o.rotation_euler[0] = math.pi / 2
        elif axis == "X":
            o.rotation_euler[1] = math.pi / 2
        b = o.modifiers.new("Rounded turned edge", "BEVEL")
        b.width = min(0.035, depth * 0.3)
        b.segments = 3
        o.modifiers.new("Weighted normals", "WEIGHTED_NORMAL")
        for p in o.data.polygons:
            p.use_smooth = True
        return attach(o, material)

    def rod(name, a, b, radius, material):
        a, b = Vector(a), Vector(b)
        o = cyl(name, (a + b) / 2, radius, (b - a).length, material, "Z")
        o.rotation_euler = (b - a).to_track_quat("Z", "Y").to_euler()
        return o

    def arch(name, x, y):
        verts, faces = [], []
        n = 32
        for i in range(n + 1):
            a = math.pi * i / n
            for r in [0.478, 0.545]:
                verts.append((x + r * math.cos(a), y, 0.47 + r * math.sin(a)))
        for i in range(n):
            k = i * 2
            faces.append((k, k + 1, k + 3, k + 2))
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(verts, [], faces)
        mesh.update()
        o = bpy.data.objects.new("Coach_" + name, mesh)
        bpy.context.collection.objects.link(o)
        solid = o.modifiers.new("Painted rim thickness", "SOLIDIFY")
        solid.thickness = 0.055
        bev = o.modifiers.new("Rounded fender lip", "BEVEL")
        bev.width = 0.022
        bev.segments = 3
        for p in mesh.polygons:
            p.use_smooth = True
        return attach(o, cream)

    # 双拼漆面与圆润顶盖。
    cube("Lower_body", (0, 0, 0.96), (4.46, 2.08, 1.18), red, 0.22)
    cube("Cabin_ivory", (0, 0, 1.67), (4.40, 2.035, 1.24), cream, 0.25)
    cube("Roof_cap", (-0.03, 0, 2.245), (4.33, 2.06, 0.24), cream, 0.12)
    cube("Undercarriage", (0, 0, 0.39), (3.82, 1.55, 0.25), seal, 0.08)

    # 玻璃缩进橡胶密封圈。
    for side in [-1, 1]:
        y = side * 1.024
        for j, x in enumerate([-1.51, -0.61, 0.29]):
            cube(f"Window_{side}_{j}_seal", (x, y, 1.77), (0.80, 0.035, 0.73), seal, 0.095)
            cube(f"Window_{side}_{j}", (x, y + side * 0.025, 1.79), (0.70, 0.022, 0.60), glass, 0.075)
        cube(f"Side_chrome_{side}", (-0.55, side * 1.067, 1.14), (3.22, 0.028, 0.045), chrome, 0.015)
        for x in [-1.41, 0.63]:
            cyl(f"Tyre_{side}_{x}", (x, side * 1.01, 0.46), 0.44, 0.28, rubber)
            cyl(f"Wheel_rim_{side}_{x}", (x, side * 1.163, 0.46), 0.292, 0.038, cream)
            cyl(f"Wheel_hub_{side}_{x}", (x, side * 1.189, 0.46), 0.195, 0.052, chrome)
            cyl(f"Wheel_center_{side}_{x}", (x, side * 1.220, 0.46), 0.115, 0.025, red)
            for j in range(5):
                a = j * math.tau / 5
                cyl(
                    f"Wheel_bolt_{side}_{x}_{j}",
                    (x + 0.15 * math.cos(a), side * 1.221, 0.46 + 0.15 * math.sin(a)),
                    0.023,
                    0.015,
                    gold,
                )
            arch(f"Fender_{side}_{x}", x, side * 1.092)

    # 双翼站徽。压低侧面饰条的光泽，留出一块完整红漆。
    for i in range(3):
        span = 0.94 - i * 0.18
        rounded_panel("Wing", (-0.40, -1.054, 0.92 - i * 0.085), (span, 0.024, 0.054), cream, 0.023)
    cyl("Brass_badge", (-0.40, -1.087, 0.83), 0.189, 0.049, gold)
    cyl("Enamel_badge", (-0.40, -1.117, 0.83), 0.159, 0.035, enamel)
    # 像素心沿用站牌里的方格，缩到手机大小也能辨认两个心瓣。
    for row, pattern in enumerate((".##.##.", "#######", "#######", ".#####.", "..###..", "...#...")):
        for column, cell in enumerate(pattern):
            if cell == "#":
                cube(
                    "Pixel_heart",
                    (-0.40 + (column - 3) * 0.034, -1.142, 0.83 + (2.5 - row) * 0.034),
                    (0.034, 0.014, 0.034),
                    cream,
                    0.001,
                )
    # 前窗与路线牌。
    cube("Front_windshield_seal", (2.179, 0, 1.79), (0.045, 1.75, 0.80), seal, 0.16)
    cube("Front_windshield", (2.208, 0, 1.80), (0.025, 1.61, 0.66), glass, 0.13)
    cube("Front_windshield_mullion", (2.232, 0, 1.79), (0.019, 0.035, 0.62), cream, 0.012)
    for y in [-0.37, 0.37]:
        rod("Windshield_wiper", (2.24, y, 1.49), (2.24, y + 0.16, 1.64), 0.016, seal)
    cube("Destination_plate", (2.195, 0, 2.25), (0.108, 0.81, 0.202), cream, 0.05)
    rounded_panel("Destination_inset", (2.252, 0, 2.25), (0.018, 0.735, 0.142), enamel, 0.055)
    # 简化路线标记。
    for y in [-0.18, -0.06, 0.06, 0.18]:
        cube("Route_board_mark", (2.266, y, 2.25), (0.009, 0.064, 0.065), lamp, 0.006)

    cube("Front_nose", (2.18, 0, 1.115), (0.16, 1.76, 0.40), red, 0.15)
    for y in [-0.73, 0.73]:
        cyl("Headlight_chrome", (2.247, y, 1.12), 0.185, 0.065, chrome, "X")
        cyl("Headlight_glass", (2.285, y, 1.12), 0.145, 0.038, lamp, "X")
        cyl("Small_turn_signal", (2.216, y, 1.37), 0.060, 0.032, gold, "X")
    cube("Front_grille", (2.279, 0, 0.91), (0.034, 0.71, 0.24), seal, 0.05)
    for z in [0.85, 0.91, 0.97]:
        cube("Grille_slats", (2.303, 0, z), (0.018, 0.61, 0.017), chrome, 0.006)
    cube("Front_bumper", (2.27, 0, 0.64), (0.23, 2.05, 0.16), chrome, 0.075)
    for y in [-0.70, 0.70]:
        cube("Bumper_overrider", (2.39, y, 0.69), (0.075, 0.095, 0.25), cream, 0.032)
    cube("Front_license", (2.402, 0, 0.68), (0.018, 0.49, 0.13), glass, 0.02)
    for y in [-0.11, 0.0, 0.11]:
        cube("License_marks", (2.415, y, 0.68), (0.008, 0.037, 0.055), cream, 0.004)

    # 双扇门与踏板。
    cube("Entry_door_outline", (1.605, -1.049, 1.34), (0.89, 0.034, 1.52), seal, 0.08)
    for x in [1.40, 1.81]:
        cube("Door_panel", (x, -1.074, 1.33), (0.385, 0.023, 1.42), cream, 0.038)
        cube("Door_upper_glass", (x, -1.094, 1.77), (0.30, 0.018, 0.60), glass, 0.038)
        cube("Door_lower_glass", (x, -1.094, 1.13), (0.27, 0.018, 0.37), glass, 0.03)
    rod("Door_handle", (1.385, -1.14, 1.26), (1.385, -1.14, 1.45), 0.018, chrome)
    cube("Door_step", (1.605, -1.12, 0.47), (1.02, 0.35, 0.10), chrome, 0.04)
    # 驾驶侧窗。
    cube("Driver_side_window_seal", (1.30, 1.025, 1.78), (1.05, 0.035, 0.73), seal, 0.09)
    cube("Driver_side_window", (1.30, 1.051, 1.79), (0.94, 0.022, 0.61), glass, 0.075)

    for side in [-1, 1]:
        rod("Mirror_stem", (1.91, side * 0.89, 1.70), (2.09, side * 1.31, 1.73), 0.025, chrome)
        cube("Mirror_housing", (2.09, side * 1.33, 1.79), (0.16, 0.16, 0.28), cream, 0.055)
        cube("Mirror_face", (2.03, side * 1.40, 1.79), (0.10, 0.012, 0.21), reflection2, 0.035)
        for x in [-2.04, 1.90]:
            cyl("Side_marker", (x, side * 1.064, 0.93), 0.043, 0.018, gold)

    cube("Rear_window_gasket", (-2.179, 0, 1.78), (0.035, 1.40, 0.69), seal, 0.11)
    cube("Rear_window", (-2.205, 0, 1.79), (0.02, 1.27, 0.56), glass, 0.085)
    cube("Rear_bumper", (-2.23, 0, 0.64), (0.16, 1.99, 0.14), chrome, 0.05)
    for y in [-0.80, 0.80]:
        cube("Rear_lamp", (-2.239, y, 1.03), (0.035, 0.13, 0.25), tail, 0.04)
    for i in range(6):
        cube("Rear_cooling_vent", (-2.245, -0.35 + i * 0.14, 0.96), (0.02, 0.062, 0.24), seal, 0.015)

    if luggage:
        # 行李架、皮革绑带和金属包角。
        for y in [-0.62, 0.62]:
            rod("Rack_side", (-1.47, y, 2.42), (0.65, y, 2.42), 0.026, chrome)
            for x in [-1.33, 0.49]:
                rod("Rack_foot", (x, y, 2.33), (x, y, 2.43), 0.023, chrome)
        for x in [-1.35, -0.90, -0.45, 0, 0.5]:
            rod("Rack_crossbar", (x, -0.64, 2.40), (x, 0.64, 2.40), 0.02, chrome)
        for j, (x, y, dx, dy, dz, material) in enumerate(
            [(-0.86, -0.03, 0.91, 0.99, 0.31, leather), (0.15, 0.02, 0.80, 0.91, 0.28, green)]
        ):
            z = 2.405 + dz / 2
            cube("Suitcase_" + str(j), (x, y, z), (dx, dy, dz), material, 0.065)
            for sx in [-1, 1]:
                for sy in [-1, 1]:
                    cube(
                        "Case_corner",
                        (x + sx * (dx / 2 - 0.045), y + sy * (dy / 2 - 0.04), z + dz / 2 - 0.025),
                        (0.11, 0.10, 0.055),
                        gold,
                        0.022,
                    )
            for sy in [-0.23, 0.23]:
                cube(
                    "Case_top_strap",
                    (x, y + sy, z + dz / 2 + 0.008),
                    (dx + 0.017, 0.055, 0.016),
                    straps,
                    0.007,
                )
                cube("Case_front_strap", (x + dx / 2 + 0.008, y + sy, z), (0.018, 0.055, dz), straps, 0.006)
                cube(
                    "Case_buckle", (x + dx / 2 + 0.021, y + sy, z + 0.03), (0.023, 0.076, 0.09), gold, 0.012
                )
            rod(
                "Case_handle",
                (x + dx / 2 + 0.04, y - 0.10, z + 0.04),
                (x + dx / 2 + 0.04, y + 0.10, z + 0.04),
                0.021,
                straps,
            )
    # 车头徽章。
    for j in range(2):
        rounded_panel(
            "Front_wing", (2.286, 0, 1.274 - j * 0.055), (0.022, 0.67 - j * 0.20, 0.036), chrome, 0.016
        )
    cyl("Front_badge", (2.305, 0, 1.25), 0.101, 0.033, gold, "X")
    cyl("Front_badge_center", (2.326, 0, 1.25), 0.070, 0.017, enamel, "X")
    return root


def restore_materials(root):
    """恢复随模型封存的原版节点材质，不创建或修改网格。"""
    paint = root.get("paint")
    if paint not in ("CORAL", "TEAL"):
        raise ValueError("Imported coach has no valid paint metadata")
    original = {}
    for obj in root.children_recursive:
        if obj.type == "MESH":
            for slot in obj.material_slots:
                if slot.material:
                    original[slot.material.name.split(".")[0]] = slot.material
    expected = {"Coach_Deep_teal_glass", "Coach_Coral_enamel", "Coach_Warm_ivory"}
    if not expected.issubset(original):
        raise ValueError("Imported coach is missing required materials")
    materials = _materials(root, paint)
    by_name = {mat.name.split(".")[0]: mat for mat in materials.values()}
    for obj in root.children_recursive:
        if obj.type == "MESH":
            for slot in obj.material_slots:
                if slot.material:
                    name = slot.material.name.split(".")[0]
                    if name not in by_name:
                        raise ValueError("Imported coach has an unknown material")
                    slot.material = by_name[name]
    return root
