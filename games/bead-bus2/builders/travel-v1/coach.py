"""旅行小巴。前向 -Y，后门位于 +Y。车漆与玻璃、象牙白饰件分材质。"""
import math

import bpy

QUARTER = math.pi / 2


def material(name, rgb, roughness=.32, metal=0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    shader = m.node_tree.nodes["Principled BSDF"]
    shader.inputs["Base Color"].default_value = (*rgb, 1)
    shader.inputs["Roughness"].default_value = roughness
    shader.inputs["Metallic"].default_value = metal
    return m


def pivot(name, xyz, parent=None):
    n = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(n)
    n.parent = parent
    n.location = xyz
    return n


def finish(obj, name, mat, parent, bevel):
    obj.name = name
    obj.parent = parent
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    if bevel:
        edge = obj.modifiers.new("SoftEdge", "BEVEL")
        edge.width, edge.segments = bevel, 4
        edge.harden_normals = True
    obj.modifiers.new("PanelNormals", "WEIGHTED_NORMAL").keep_sharp = True
    return obj


def panel(name, pos, size, radius, bevel, mat, parent, face="top", pitch=0):
    # 先画大圆角的面，再沿厚度倒一圈小圆角。薄窗框不受厚度限制。
    w, h, depth = size
    corners = []
    for i, (sx, sy) in enumerate(((1, 1), (-1, 1), (-1, -1), (1, -1))):
        for j in range(7):
            a = (i + j / 6) * QUARTER
            corners.append((sx*(w/2-radius)+radius*math.cos(a), sy*(h/2-radius)+radius*math.sin(a)))
    n = len(corners)
    vertices = [(x, y, z) for z in (-depth/2, depth/2) for x, y in corners]
    faces = [tuple(reversed(range(n))), tuple(range(n, n*2))]
    for i in range(n):
        j = (i+1) % n
        faces.append((i, j, j+n, i+n))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = pos
    obj.rotation_euler = {"top": (0, 0, 0), "front": (QUARTER-pitch, 0, 0),
                          "side": (QUARTER, 0, QUARTER)}[face]
    return finish(obj, name, mat, parent, bevel)


def build(paint):
    enamel = material("Paint", {"CORAL": (.88, .060, .024), "NEUTRAL": (.79, .79, .79)}[paint], .21, .08)
    ivory = material("Ivory", (.96, .80, .54), .34)
    window = material("SeaGlass", (.036, .165, .255), .19, .24)
    gloss = material("SkyGlint", (.35, .7, .83), .20, .18)
    rubber = material("Tyre", (.016, .021, .029), .54)
    navy = material("Trim", (.019, .032, .045), .33)
    chrome = material("SatinChrome", (.53, .58, .60), .32, .56)
    lens = material("Lamp", (1, .91, .65), .20)
    amber = material("Amber", (1, .31, .016), .30)
    signal = material("TailLamp", (.55, .011, .009))
    root = pivot("TravelCoach", (0, 0, 0))

    def body(name, pos, size, radius, bevel, mat, face="top", pitch=0):
        return panel(name, pos, size, radius, bevel, mat, root, face, pitch)

    def disc(name, pos, radius, depth, mat, lateral=False, pitch=0):
        rot = (0, QUARTER, 0) if lateral else (QUARTER-pitch, 0, 0)
        bpy.ops.mesh.primitive_cylinder_add(vertices=36, radius=radius, depth=depth, location=pos, rotation=rot)
        return finish(bpy.context.object, name, mat, root, min(.036, depth*.35, radius*.23))

    body("Chassis", (0, 0, .34), (1.84, 3.53, .23), .28, .08, navy)
    body("Sill", (0, .03, .47), (2.01, 3.63, .18), .25, .075, ivory)
    # 主体止于后门内侧。门柱框住真正的凹入式上车口。
    body("Coachwork", (0, -.23, .81), (2.04, 3.30, .96), .29, .15, enamel)
    body("Saloon", (0, -.054, 1.48), (1.975, 2.958, 1.11), .24, .15, enamel)
    body("Hood", (0, -1.571, 1.035), (2.02, .72, .43), .265, .15, enamel)
    body("RoofSeam", (0, .164, 1.94), (2.0, 3.39, .125), .32, .048, ivory)
    body("Roof", (0, .165, 2.025), (2.042, 3.43, .305), .34, .145, enamel)
    body("Crown", (0, .174, 2.159), (1.77, 3.13, .088), .28, .042, enamel)

    # 前风挡向后倾，关内俯视时仍能看清玻璃。
    slope = math.radians(24)
    for name, dy, w, h, r, mat in [
        ("WindshieldRim", 0, 1.86, .869, .216, ivory),
        ("WindshieldSeal", -.033, 1.786, .798, .182, navy),
        ("Windshield", -.055, 1.705, .72, .155, window),
    ]:
        body(name, (0, -1.577+dy, 1.539), (w, h, .083), r, .032, mat, "front", slope)
    body("GlassEdge", (-.162, -1.568, 1.78), (1.026, .022, .012), .01, .004, gloss, "front", slope)
    body("FrontApron", (0, -1.857, .682), (1.94, .535, .21), .228, .092, ivory, "front")
    body("Bumper", (0, -1.90, .401), (1.94, .16, .184), .078, .067, chrome, "front")
    body("Intake", (0, -1.968, .664), (.655, .204, .047), .098, .017, navy, "front")
    body("GrilleBar", (0, -1.997, .67), (.534, .028, .019), .012, .006, chrome, "front")
    disc("Badge", (0, -1.93, 1.061), .105, .047, ivory, pitch=.38)
    disc("Pin", (0, -1.96, 1.072), .060, .022, enamel, pitch=.38)
    for s in (-1, 1):
        for name, y, z, r, thick, mat in [
            ("HeadlampRing", -1.954, .796, .219, .098, navy),
            ("HeadlampBezel", -2.001, .808, .184, .066, chrome),
            ("HeadlampLens", -2.044, .821, .152, .083, lens),
        ]:
            disc(name, (s*.651, y, z), r, thick, mat, pitch=.26)
        body("Indicator", (s*.658, -1.962, .544), (.16,.056,.036), .026,.014, amber, "front")
        for y in (-1.159, 1.159):
            for name, x, r, d, mat in [("Wheel", .974,.359,.20,rubber), ("Hub", 1.064,.243,.067,ivory),
                                       ("Rim", 1.10,.172,.044,chrome), ("Cap", 1.124,.111,.035,enamel)]:
                disc(name, (x*s, y, .36), r, d, mat, True)
        for y, w in [(-.925,.871), (.067,.945), (1.043,.86)]:
            body("SideSeal", (s*.986,y,1.535), (w,.705,.076), .138,.031, navy,"side")
            body("SideGlass", (s*1.018,y,1.535), (w-.069,.63,.046), .112,.020,window,"side")
            body("SideGlint", (s*1.041,y-.066,1.762), (w*.54,.018,.012), .008,.004,gloss,"side")
        body("Waist", (s*1.012,.026,1.117), (3.20,.080,.06), .035,.022,ivory,"side")
        body("MirrorStem", (s*1.042,-1.383,1.405), (.282,.084,.107), .038,.032,navy)
        body("Mirror", (s*1.159,-1.451,1.475), (.143,.313,.13), .068,.051,enamel,"front")
        body("Pillar", (s*.926,1.575,1.177), (.192,.56,1.55), .089,.055,enamel)
        body("RearMarker", (s*.915,1.862,.81), (.102,.287,.052), .05,.018,signal,"front")

    body("Entry", (0,1.425,1.194), (1.69,1.485,.03), .045,.012,navy,"front")
    body("Step", (0,1.686,.474), (1.706,.559,.103), .046,.037,chrome)
    body("Tread", (0,1.663,.533), (1.612,.384,.029), .041,.01,rubber)
    pivot("Boarding", (0,1.965,.526), root)
    for side, name in [(-1, "Left"), (1, "Right")]:
        # 铰链位于车尾外侧，两扇门在自身局部空间构建，门缝留在中轴。
        hinge = pivot("RearHinge"+name, (side*.835,1.912,1.2), root)
        hinge["swingDegrees"] = -side*119
        hinge["overshootDegrees"] = -side*125
        def leaf(part, y, z, w, h, depth, radius, mat, x=.42):
            panel(name+part, (-side*x,y,z), (w,h,depth), radius, min(.03,depth*.37), mat, hinge, "front")
        leaf("Panel",0,.018,.813,1.36,.091,.069,enamel)
        leaf("GlassRim",0,.33,.706,.61,.116,.102,navy)
        leaf("Glass",0,.33,.632,.54,.138,.086,window)
        leaf("Stripe",0,-.074,.805,.078,.102,.019,ivory)
        leaf("Handle",.054,-.233,.131,.05,.047,.023,chrome,.685)
