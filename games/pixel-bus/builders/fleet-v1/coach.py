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


def build(style):
    swift = style == "swift"
    enamel = material("Paint", (.018, .44, .48) if swift else (.97, .105, .035), .20, .08)
    ivory = material("Ivory", (1, .84, .53), .32)
    window = material("SeaGlass", (.031, .208, .338), .18, .18)
    gloss = material("Sky", (.38, .81, 1), .23)
    navy = material("Trim", (.012, .024, .043), .36)
    chrome = material("Chrome", (.48, .58, .62), .28, .52)
    bulb = material("Lens", (1, .97, .79), .18)
    amber = material("Amber", (1, .41, .035))
    signal = material("Red", (.58, .008, .006))
    root = pivot("Shuttle", (0, 0, 0))
    root["style"] = style

    def body(name, pos, size, radius, bevel, mat, face="top", pitch=0):
        return panel(name, pos, size, radius, bevel, mat, root, face, pitch)

    def disc(name, pos, radius, depth, mat, lateral=False, pitch=0):
        rot = (0, QUARTER, 0) if lateral else (QUARTER-pitch, 0, 0)
        bpy.ops.mesh.primitive_cylinder_add(vertices=36, radius=radius, depth=depth, location=pos, rotation=rot)
        return finish(bpy.context.object, name, mat, root, min(.041, depth*.35, radius*.24))

    body("Chassis", (0, 0, .36), (1.84, 3.48, .25), .28, .10, navy)
    body("Sill", (0, .03, .47), (1.99, 3.58, .18), .25, .075, ivory)
    body("Body", (0, -.19, .855), (2.07, 3.41, 1.03), .32, .18, enamel)
    body("Cabin", (0, -.02, 1.438), (1.99, 2.95, .98), .28, .145, enamel)
    body("Hood", (0, -1.595, 1.03), (2.04, .71, .51), .30, .175, enamel)
    # 两款车共用门柱与轴距。飞燕的深色环窗向上收肩，顶面内嵌同色翼纹。
    body("Canopy", (0, .216, 1.914), (2.02, 3.34, .295), .35, .14, navy if swift else ivory)
    body("Roof", (0, .217, 2.035), (2.046, 3.37, .35), .40 if swift else .32, .17,
         ivory if swift else enamel)
    if swift:
        body("Dome", (0, .20, 2.155), (1.66, 3.27, .28), .56, .133, enamel)
        for s in [-1, 1]:
            wing = body("Wing", (.34*s,-.83,2.288), (.74,.119,.039), .042, .013, ivory)
            wing.rotation_euler.z = s*.32
    else:
        body("Dome", (0, .211, 2.155), (1.845, 3.176, .235), .302, .114, enamel)
        body("SunEdge", (-.765,.84,2.274), (.064,.95,.014), .021,.005,ivory)
    slope = .51 if swift else .405
    body("Pillars", (0,-1.461,1.45), (1.99,.962,.331), .227,.103, enamel,"front",slope)
    for name, dy, w, h, r, mat in [
        ("Rim", 0, 1.951, .914, .23, navy if swift else ivory),
        ("Seal", -.034, 1.86, .843, .192, navy),
        ("Glass", -.063, 1.762, .748, .166, window),
    ]:
        body(name, (0, -1.602+dy, 1.522), (w, h, .091), r, .038, mat, "front", slope)
    for x, w in [(-.212, .92), (.41,.177)]:
        body("Glint", (x,-1.717+.211*math.sin(slope),1.522+.211*math.cos(slope)), (w,.043,.032),
             .021,.012, gloss,"front",slope)
    body("Apron", (0,-1.897,.781), (1.96,.68,.27), .272,.125, navy if swift else ivory,"front")
    body("Bumper", (0,-1.985,.478), (1.905,.19,.216), .092,.082, ivory if swift else chrome,"front")
    body("Grille", (0,-2.048,.767), (.698,.212,.069), .10,.028, chrome if swift else navy,"front")
    body("GrilleLine", (0,-2.087,.777), (.521,.046,.023), .022,.009,navy if swift else chrome,"front")
    disc("Badge", (0,-1.97,1.139), .109,.068,ivory,pitch=.55)
    disc("Pin", (0,-2.003,1.161), .061,.027,amber,pitch=.55)
    for s in (-1, 1):
        if swift:
            for name,w,h,y,mat in [("WingLamp",.557,.28,-2.023,amber),("WingLens",.49,.194,-2.074,bulb)]:
                lamp = body(name,(s*.64,y,.901),(w,h,.121),h*.47,.052,mat,"front",.52)
                lamp.rotation_euler.y = -s*.30
        else:
            for name,y,z,r,mat in [("Ring",-2.01,.89,.245,navy),("Bezel",-2.065,.923,.21,amber),
                                   ("RoundLens",-2.107,.949,.176,bulb)]:
                disc(name,(s*.641,y,z),r,.11,mat,pitch=.48)
        for y in (-1.18,1.14):
            for name,x,r,d,mat in [("Wheel",.971,.36,.205,navy),("Hub",1.061,.25,.07,ivory),
                                    ("Trim",1.103,.164,.04,chrome),("Cap",1.125,.115,.036,enamel)]:
                disc(name, (s*x,y,.36),r,d,mat,True)
        panes = [(-.675,1.35),(.783,1.402)] if swift else [(-.936,.84),(.045,.936),(1.015,.85)]
        for y,w in panes:
            body("SideWindow",(s*.99,y,1.515),(w,.675,.085),.15,.037,navy,"side")
            body("Pane",(s*1.02,y,1.517),(w-.076,.594,.062),.116,.026,window,"side")
            body("Reflection",(s*1.052,y-.04,1.724),(w*.6,.03,.015),.014,.006,gloss,"side")
        body("Waist",(s*1.021,.04,1.109),(3.23,.108,.073),.05,.031,ivory,"side")
        body("Stem",(s*1.046,-1.395,1.403),(.265,.12,.11),.052,.039,navy)
        body("Mirror",(s*1.137,-1.452,1.47),(.188,.309,.204),.09,.078,enamel,"front")
        body("Pillar",(s*.926,1.575,1.177),(.192,.56,1.55),.089,.055,enamel)
        body("TailLight",(s*.92,1.85,.801),(.112,.291,.051),.052,.02,signal,"front")

    body("Aisle",(0,1.51,1.195),(1.681,1.41,.046),.062,.02,navy,"front")
    body("Step",(0,1.68,.463),(1.71,.59,.109),.05,.04,chrome)
    pivot("Boarding",(0,1.975,.518),root)
    for side, name in [(-1,"Left"), (1,"Right")]:
        hinge = pivot("RearHinge"+name,(side*.835,1.938,1.2),root)
        hinge["swingDegrees"] = -side*121
        hinge["overshootDegrees"] = -side*126

        def leaf(part, y, z, w, h, depth, radius, mat, x=.416):
            panel(name+part,(-side*x,y,z),(w,h,depth),radius,min(.04,depth*.38),mat,hinge,"front")

        leaf("Panel",0,-.009,.805,1.34,.155,.089,enamel)
        leaf("Rim",0,.275,.71,.684,.184,.18 if swift else .091,navy)
        leaf("Glass",0,.275,.627,.59,.205,.16 if swift else .081,window)
        leaf("Stripe",0,-.138,.79,.082,.172,.03,ivory)
        leaf("Handle",.09,-.25,.137,.058,.049,.024,chrome,.67)
