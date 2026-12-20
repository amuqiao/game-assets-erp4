"""大头、大拳套与厚底大鞋的卡通乘客；一副骨架控制全部十个蒙皮网格。"""
import math

import bpy
from mathutils import Vector

from rig import POSES, animate, bind, create_rig, rest_chains

STYLES = ("default", "sky", "sun", "pixel", "sketch")


def material(name, color, roughness=.36):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = mat.node_tree.nodes["Principled BSDF"]
    shader.inputs["Base Color"].default_value = (*color, 1)
    shader.inputs["Roughness"].default_value = roughness
    return mat


def finish(obj, name, mat):
    obj.name = name
    obj.data.materials.append(mat)
    for polygon in obj.data.polygons:
        polygon.use_smooth = True
    return obj


def box(name, dimensions, bevel, mat, position=(0, 0, 0), segments=5):
    bpy.ops.mesh.primitive_cube_add(location=position)
    obj = finish(bpy.context.object, name, mat)
    obj.scale = Vector(dimensions) / 2
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    modifier = obj.modifiers.new("RoundedEdges", "BEVEL")
    modifier.width, modifier.segments = bevel, segments
    modifier.harden_normals = True
    obj.modifiers.new("SurfaceNormals", "WEIGHTED_NORMAL").keep_sharp = True
    return obj


def ellipsoid(name, dimensions, mat, position):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=20, ring_count=12, location=position)
    obj = finish(bpy.context.object, name, mat)
    obj.scale = Vector(dimensions) / 2
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return obj


def join_shapes(name, pieces, fuse=False):
    """合并同色部件，可用体素融合拳套或鞋面；鞋底保留外扩台阶。"""
    for obj in pieces:
        bpy.context.view_layer.objects.active = obj
        for modifier in list(obj.modifiers):
            bpy.ops.object.modifier_apply(modifier=modifier.name)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in pieces:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = pieces[0]
    bpy.ops.object.join()
    obj = pieces[0]
    obj.name = name
    if fuse:
        modifier = obj.modifiers.new("FuseShapes", "REMESH")
        modifier.mode = "VOXEL"
        modifier.voxel_size = .009
        modifier.use_smooth_shade = True
        bpy.ops.object.modifier_apply(modifier=modifier.name)
        modifier = obj.modifiers.new("PolishShapes", "SMOOTH")
        modifier.factor, modifier.iterations = .55, 3
        bpy.ops.object.modifier_apply(modifier=modifier.name)
    for polygon in obj.data.polygons:
        polygon.use_smooth = True
    obj.select_set(False)
    return obj


def glove(label, side, wrist, paint):
    """四指并成略扁的方拳面，拇指向内搭住拳侧，腕口明显收细。"""
    wrist = Vector(wrist)
    palm = box(label + "Glove", (.235, .205, .222), .092, paint, wrist + Vector((0, -.035, -.089)))
    thumb = ellipsoid("GloveThumb", (.105, .13, .15), paint,
                      wrist + Vector((-side * .106, -.08, -.075)))
    neck = ellipsoid("GloveWrist", (.14, .145, .15), paint, wrist + Vector((0, 0, .018)))
    return join_shapes(label + "Glove", (palm, thumb, neck), fuse=True)


def shoe(label, ankle, paint, pixel):
    """鞋头宽鼓、后跟收窄，厚底平整且比鞋面略宽，不画纹样。"""
    x = ankle[0]
    if pixel:
        upper = box(label + "Shoe", (.22, .315, .15), .044, paint, (x, -.06, .115), 1)
        heel = box("ShoeHeel", (.18, .14, .155), .032, paint, (x, .028, .12), 1)
    else:
        upper = ellipsoid(label + "Shoe", (.236, .308, .19), paint, (x, -.077, .109))
        heel = ellipsoid("ShoeHeel", (.20, .206, .20), paint, (x, .009, .122))
        upper = join_shapes(label + "Shoe", (upper, heel), fuse=True)
    sole = box("ShoeSole", (.226, .34, .061), .029, paint, (x, -.06, .0305), 1 if pixel else 4)
    if pixel:
        return join_shapes(label + "Shoe", (upper, heel, sole))
    # 平底保留厚度，鞋尖与鞋跟从俯视看都为圆弧。
    bpy.context.view_layer.objects.active = sole
    for modifier in list(sole.modifiers):
        bpy.ops.object.modifier_apply(modifier=modifier.name)
    for vertex in sole.data.vertices:
        vertex.co.x *= (1 - .86 * (abs(vertex.co.y) / .17) ** 3) ** .34
    return join_shapes(label + "Shoe", (upper, sole))


def mesh_object(name, vertices, faces, paint):
    mesh = bpy.data.meshes.new(name + "Mesh")
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return finish(obj, name, paint)


def smoothstep(value):
    value = max(0, min(1, value))
    return value * value * (3 - 2 * value)


def limb(name, points, widths, paint):
    """连续皮肤穿过肘膝；中间多环双骨混合，不用球体模拟关节。"""
    points = list(map(Vector, points))
    vertices, faces, parameters = [], [], []
    rings, sides = 24, 16
    for ring in range(rings + 1):
        t = ring / rings
        segment = min(1, int(t * 2))
        u = t * 2 - segment
        a, b = points[segment:segment + 2]
        before = points[max(0, segment - 1)]
        after = points[min(2, segment + 2)]
        ta, tb = (b - before) * .5, (after - a) * .5
        center = (2 * u**3 - 3 * u**2 + 1) * a + (u**3 - 2 * u**2 + u) * ta + (-2 * u**3 + 3 * u**2) * b + (u**3 - u**2) * tb
        tangent = ((6*u**2 - 6*u) * (a - b) + (3*u**2 - 4*u + 1) * ta + (3*u**2 - 2*u) * tb).normalized()
        normal = tangent.cross(Vector((1, 0, 0))).normalized()
        binormal = tangent.cross(normal).normalized()
        radius = widths[segment] * (1 - u) + widths[segment + 1] * u
        for side in range(sides):
            angle = side * math.tau / sides
            vertices.append(center + radius * (math.cos(angle) * normal + math.sin(angle) * binormal))
            parameters.append(t)
        if ring:
            for side in range(sides):
                a_i, b_i = (ring - 1) * sides + side, (ring - 1) * sides + (side + 1) % sides
                faces.append((a_i, b_i, b_i + sides, a_i + sides))
    faces.append(tuple(reversed(range(sides))))
    faces.append(tuple(range(rings * sides, (rings + 1) * sides)))
    return mesh_object(name, vertices, faces, paint), parameters


def torso(paint):
    # 下摆、腰、胸和头底过渡，各圈半径控制卡通收腰剪影。
    profile = ((.255, .065, .065), (.28, .115, .105), (.34, .145, .125),
               (.43, .174, .149), (.52, .178, .146), (.59, .166, .145),
               (.66, .09, .085), (.69, .045, .045))
    vertices, faces = [], []
    sides = 24
    for ring, (z, radius_x, radius_y) in enumerate(profile):
        for side in range(sides):
            angle = side * math.tau / sides
            vertices.append((radius_x * math.cos(angle), radius_y * math.sin(angle), z))
        if ring:
            for side in range(sides):
                a, b = (ring - 1) * sides + side, (ring - 1) * sides + (side + 1) % sides
                faces.append((a, b, b + sides, a + sides))
    faces.append(tuple(reversed(range(sides))))
    faces.append(tuple(range((len(profile) - 1) * sides, len(profile) * sides)))
    return mesh_object("Torso", vertices, faces, paint)


def build(style):
    if style not in STYLES:
        raise ValueError("Unknown passenger style: " + str(style))
    colors = {"default": (1, .025, .035), "sky": (.025, .56, .73),
              "sun": (1, .55, .035), "pixel": (.37, .095, .79), "sketch": (.08, .63, .34)}
    paint = material("Paint", colors[style])
    root = bpy.data.objects.new("Passenger", None)
    bpy.context.collection.objects.link(root)
    root["style"], root["pose_frames"] = style, str(POSES)
    for name, value in POSES.items():
        root["pose_" + name] = value
    rig = create_rig(root)
    radius = {"default": .115, "sky": .105, "sun": .125, "pixel": .075, "sketch": .095}[style]
    head = box("HeadShape", (1, .84, .96), radius, paint, (0, 0, 1.13), 1 if style == "pixel" else 5)
    bind(head, rig, lambda _i, _v: {"Head": 1})
    body = torso(paint)

    def torso_weights(_index, vertex):
        blend = smoothstep((vertex.z - .32) / .25)
        return {"Hips": 1 - blend, "Spine": blend}

    bind(body, rig, torso_weights)
    for side, label in ((-1, "L"), (1, "R")):
        chains = rest_chains(side)
        for part, bones, radii in (("arm", ("UpperArm", "Forearm"), (.081, .073, .062)),
                                   ("leg", ("Thigh", "Shin"), (.10, .09, .08))):
            mesh, parameters = limb(label + ("Arm" if part == "arm" else "Leg"), chains[part], radii, paint)

            def weights(index, _vertex, samples=parameters, names=bones, prefix=label):
                blend = smoothstep((samples[index] - .15) / .70)
                return {prefix + names[0]: 1 - blend, prefix + names[1]: blend}

            bind(mesh, rig, weights)
        fist = glove(label, side, chains["arm"][-1], paint)
        bind(fist, rig, lambda _i, _v, name=label + "Hand": {name: 1})
        foot = shoe(label, chains["leg"][-1], paint, style == "pixel")
        bind(foot, rig, lambda _i, _v, name=label + "Foot": {name: 1})
    animate(rig)
    return root
