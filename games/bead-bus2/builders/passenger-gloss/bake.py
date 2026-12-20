"""同一份动画 GLB 的三种正交取景。图集第 0 格站立，1–8 跑步。"""
import math

import bpy
import numpy as np
from mathutils import Vector


def studio(op):
    scene = bpy.context.scene
    cam = bpy.data.cameras.new("Studio")
    obj = bpy.data.objects.new("Studio", cam)
    scene.collection.objects.link(obj)
    scene.camera = obj
    cam.type = "ORTHO"
    cam.sensor_fit = "HORIZONTAL"
    scene.render.engine = "CYCLES"
    scene.cycles.samples = {"DRIVE": 8, "SHINE": 8, "RUN": 36, "PORTRAIT": 160}[op]
    scene.cycles.max_bounces = 2
    scene.cycles.use_denoising = False
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.world = bpy.data.worlds.new("Sky")
    scene.world.use_nodes = True
    scene.world.node_tree.nodes["Background"].inputs["Color"].default_value = (.6, .68, .77, 1)
    scene.world.node_tree.nodes["Background"].inputs["Strength"].default_value = .64
    for label, xyz, power, size in (("Key", (-3,-4,6), 470, 4),
                                     ("Softbox", (4,-2,3), 140, 4),
                                     ("Rim", (1,3,4), 310, 3)):
        lamp = bpy.data.lights.new(label, "AREA")
        lamp.energy, lamp.size = power, size
        lamp.shape = "DISK"
        light = bpy.data.objects.new(label, lamp)
        scene.collection.objects.link(light)
        light.location = xyz
        light.rotation_euler = (Vector((0,0,1)) - light.location).to_track_quat("-Z","Y").to_euler()
    ink = bpy.data.materials.new("Tomato")
    ink.use_nodes = True
    shader=ink.node_tree.nodes.get("Principled BSDF")
    for obj in scene.objects:
        if obj.type=="MESH":
            obj.data.materials.clear()
            obj.data.materials.append(ink)
    if op in ("DRIVE","SHINE"):
        shader.inputs["Base Color"].default_value=(.68,.68,.68,1)
        shader.inputs["Roughness"].default_value=.47
    else:
        # 平面只做轻微凸面的光学处理，保留模型尺寸和剪影。
        head=next(o for o in scene.objects if o.type=="MESH" and o.name!="Body")
        mesh=head.data
        normals=[]
        for loop in mesh.loops:
            n=mesh.corner_normals[loop.index].vector.copy()
            p=mesh.vertices[loop.vertex_index].co-Vector((0,-.043,1.22))
            normals.append((n+(p-n*n.dot(p))*.235).normalized())
        mesh.normals_split_custom_set(normals)
        # 珐琅玩具的清漆层，正面为亮红，侧面保留朱红色而不泛灰。
        shader.inputs["Base Color"].default_value=(.8,.006,.009,1)
        shader.inputs["Roughness"].default_value=.315
        shader.inputs["Specular IOR Level"].default_value=.42
        shader.inputs["Coat Weight"].default_value=.34
        shader.inputs["Coat Roughness"].default_value= .158
        scene.view_settings.view_transform="Standard"
        scene.view_settings.exposure=-.32
        scene.world.node_tree.nodes["Background"].inputs["Strength"].default_value=.36
        for name,xyz,power,w,h in (
            ("Key",(.65,-4.2,4.9),555,3.75,1.35),
            ("Softbox",(-3.9,-.9,1.33),32,3.8,4.0),
            ("Rim",(-2.3,3.75,3.55),340,1.85,3.2),
            ("Kicker",(3.5,-2.9,1.2),46,.53,2.6),
            ("Bounce",(-1.25,-2,-2.1),16,3.5,2.5)):
            if name not in bpy.data.objects:
                lamp=bpy.data.objects.new(name,bpy.data.lights.new(name,"AREA"))
                scene.collection.objects.link(lamp)
            else:
                lamp=bpy.data.objects[name]
            lamp.location=xyz
            lamp.rotation_euler=(Vector((0,0,1))-lamp.location).to_track_quat("-Z","Y").to_euler()
            lamp.data.energy=power
            lamp.data.shape="RECTANGLE"
            lamp.data.size=w
            lamp.data.size_y=h
    return scene


def view(scene, width, target_z, yaw, elevation, target_y=0):
    yaw, elevation = map(math.radians, (yaw, elevation))
    look = Vector((math.sin(yaw)*math.cos(elevation), -math.cos(yaw)*math.cos(elevation), math.sin(elevation)))
    camera = scene.camera
    camera.data.ortho_scale = width
    camera.location = Vector((0,target_y,target_z)) + look * 8
    camera.rotation_euler = (-look).to_track_quat("-Z", "Y").to_euler()


def shot(scene, frame, size):
    scene.frame_set(frame)
    scene.render.resolution_x, scene.render.resolution_y = size
    bpy.ops.render.render(write_still=True)
    image = bpy.data.images.load(scene.render.filepath, check_existing=False)
    pixels = np.array(image.pixels[:], dtype=np.float32).reshape(size[1], size[0], 4)[::-1]
    bpy.data.images.remove(image)
    return pixels


# 动画第 0 帧为原站姿。每隔三帧取一张，跳过闭环的重复姿势。
RUN=range(1,25,3)


def drive(scene):
    # 仅在渲染副本上按原站姿分区，保留每个顶点的蒙皮和动画。
    import bmesh
    body=bpy.data.objects["Body"]
    head=next(o for o in scene.objects if o.type=="MESH" and o!=body)
    arms=body.copy()
    arms.data=body.data.copy()
    scene.collection.objects.link(arms)
    for obj,keep_hand in [(body,False),(arms,True)]:
        data=bmesh.new()
        data.from_mesh(obj.data)
        def on_arm(v):
            return abs(v.co.x)>.224 and v.co.z>.264
        bmesh.ops.delete(data,geom=[v for v in data.verts if on_arm(v)!=keep_hand],context='VERTS')
        data.to_mesh(obj.data)
        data.free()
    scene.render.pixel_aspect_y=1.04
    def layer(part,frame,z,elev,y=0,width=48/46):
        for o in (head,body,arms): o.hide_render=o!=part
        view(scene,width,z,0,elev,y)
        return shot(scene,frame,(144,180)).reshape(60,3,48,3,4).mean(axis=(1,3))

    def over(f,b):
        fa,ba=f[...,3:4],b[...,3:4]
        alpha=fa+ba*(1-fa)
        rgb=(f[...,:3]*fa+b[...,:3]*ba*(1-fa))/np.maximum(alpha,1e-8)
        return np.concatenate([rgb,alpha],axis=2)

    cap=layer(head,0,1.34,85,-.179)
    cap[...,3]=cap[...,3]>.35
    light=cap[...,:3].mean(axis=2)
    y,x=np.mgrid[:60,:48]
    weight=np.clip(np.minimum((22-abs(x-23))/10,(23-abs(y-18.5))/14.5),0,1)
    light*=(1-.10*x/47)*1.08
    light+=(1-light)*weight
    bevel=.117*np.exp(-((43-y)/3.9)**2)+.13*np.exp(-((x-45)/3.6)**2)
    bevel+=.06*np.exp(-((x-2)/2.8)**2)+.06*np.exp(-((y-4)/2.6)**2)
    light*=1-bevel*(1-weight)
    cap[...,:3]=light[...,None]
    cap[44:]=0
    result=[]
    for f in [0,*RUN]:
        if f==0:
            lower=layer(body,0,1.25,85,.064,1.25)
        else:
            feet=layer(body,f,.502,35,0,1.16)
            hands=layer(arms,f,.688,38,0,1.12)
            lower=over(hands,feet)
        cell=over(cap,lower)
        cell[...,:3]=cell[...,:3].mean(axis=2)[...,None]
        cell[:,[0,-1]]=0
        cell[[0,-1]]=0
        cell[cell[...,3]<.01]=0
        result.append(cell)
    return np.hstack(result)


def polish(image):
    # 只对同色相邻像素降采样噪声，保留灯箱轮廓与各帧的原始透明度。
    center=image[...,:3]
    pad=np.pad(image,((2,2),(2,2),(0,0)),mode="edge")
    total=np.zeros_like(center)
    weights=np.zeros_like(image[...,3:])
    for dx in range(-2,3):
        for dy in range(-2,3):
            tile=pad[dy+2:dy+2+len(image),dx+2:dx+2+image.shape[1]]
            delta=tile[...,:3]-center
            w=tile[...,3:]*np.exp(-np.sum(delta**2,axis=2,keepdims=True)/.028-(dx*dx+dy*dy)/4)
            total+=tile[...,:3]*w
            weights+=w
    center[:]=total/np.maximum(weights,1e-8)
    return image


def render(op,work):
    scene=studio(op)
    scene.render.filepath=str(work/"pose.png")
    if op=="DRIVE":
        sheet=drive(scene)
    elif op=="SHINE":
        from glint import glint
        bpy.data.objects["Body"].hide_render=True
        scene.render.pixel_aspect_y=1.04
        view(scene,48/46,1.34,0,85,-.179)
        cap=shot(scene,0,(144,180)).reshape(60,3,48,3,4).mean(axis=(1,3))
        sheet=np.ones((60,48,4),dtype=np.float32)
        sheet[...,3]=glint()*(cap[...,3]>.35)
        sheet[44:]=0
    elif op=="RUN":
        view(scene,2.14,.91,-42,5,-.068)
        sheet=np.hstack([polish(shot(scene,f,(256,256))) for f in RUN])
    elif op=="PORTRAIT":
        view(scene,2.12,.936,-44,4,-.075)
        scene.camera.rotation_euler.rotate_axis("Z",math.radians(9))
        sheet=polish(shot(scene,22,(384,384)))
    else:
        raise ValueError(op)
    out=bpy.data.images.new("Sheet",sheet.shape[1],sheet.shape[0],alpha=True)
    out.pixels.foreach_set(sheet[::-1].ravel())
    out.filepath_raw=str(work/"image.png")
    out.file_format="PNG"
    out.save()
