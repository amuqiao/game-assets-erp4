"""乘客专用十六骨骨架，解析关节姿态与连续蒙皮；不依赖约束或运行时求解器。"""
import math

import bpy
from mathutils import Matrix, Quaternion, Vector

import numpy as np


def rest_chains(side):
    return {
        "arm": ((side * .159, -.009, .646), (side * .288, .023, .565), (side * .35, -.041, .468)),
        "leg": ((side * .094, .009, .410), (side * .127, .003, .292), (side * .151, .014, .164)),
    }


def frame_matrix(a, b):
    """以局部 Y 沿骨长，固定世界 X 的投影作为横轴，避免垂直骨发生翻转。"""
    a, b = Vector(a), Vector(b)
    y_axis = (b - a).normalized()
    x_axis = Vector((1, 0, 0))
    x_axis = (x_axis - y_axis * x_axis.dot(y_axis)).normalized()
    matrix = Matrix((x_axis, y_axis, x_axis.cross(y_axis))).transposed().to_4x4()
    matrix.translation = a
    return matrix


def create_rig(root):
    data = bpy.data.armatures.new("PassengerSkeleton")
    rig = bpy.data.objects.new("PassengerRig", data)
    bpy.context.collection.objects.link(rig)
    rig.parent = root
    bpy.context.view_layer.objects.active = rig
    rig.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")

    def bone(name, a, b, parent=None):
        edit = data.edit_bones.new(name)
        edit.head, edit.tail = a, b
        direction = (Vector(b) - Vector(a)).normalized()
        edit.align_roll(Vector((1, 0, 0)).cross(direction))
        if parent:
            edit.parent = data.edit_bones[parent]
        return edit

    bone("Root", (0, 0, 0), (0, 0, .15))
    bone("Hips", (0, 0, .405), (0, 0, .48), "Root")
    bone("Spine", (0, 0, .405), (0, 0, .65), "Hips")
    bone("Head", (0, 0, .65), (0, 0, 1.13), "Spine")
    for side, label in ((-1, "L"), (1, "R")):
        chains = rest_chains(side)
        shoulder, elbow, wrist = chains["arm"]
        hip, knee, ankle = chains["leg"]
        bone(label + "UpperArm", shoulder, elbow, "Spine")
        bone(label + "Forearm", elbow, wrist, label + "UpperArm")
        bone(label + "Hand", wrist, Vector(wrist) + Vector((0, -.035, -.11)), label + "Forearm")
        bone(label + "Thigh", hip, knee, "Hips")
        bone(label + "Shin", knee, ankle, label + "Thigh")
        bone(label + "Foot", ankle, Vector(ankle) + Vector((0, -.18, -.05)), label + "Shin")
    bpy.ops.object.mode_set(mode="OBJECT")
    rig.select_set(False)
    return rig


def bind(obj, rig, weights):
    """顶点只接受显式权重，不用自动权重猜测卡通肩髋和大手大脚。"""
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    obj.parent = rig
    groups = {}
    for index, vertex in enumerate(obj.data.vertices):
        values = weights(index, vertex.co)
        total = sum(values.values())
        if not math.isclose(total, 1, abs_tol=1e-6) or any(weight < 0 for weight in values.values()):
            raise ValueError("Invalid passenger skin weights: " + obj.name)
        for name, weight in values.items():
            if weight > 0:
                if name not in groups:
                    groups[name] = obj.vertex_groups.new(name=name)
                groups[name].add([index], weight, "REPLACE")
    modifier = obj.modifiers.new("PassengerSkin", "ARMATURE")
    modifier.object = rig
    # GLB 使用线性混合蒙皮，制作预览与交付保持一致。
    modifier.use_deform_preserve_volume = False
    obj.select_set(False)


def step(v,lo,hi):
    u=np.clip((v-lo)/(hi-lo),0,1)
    return u*u*(3-2*u)


def skin(body,rig):
    # 以白模原网格为基础，沿网格相邻边平滑权重，腋下与大腿之间不跨空气混合。
    xyz=np.empty(len(body.data.vertices)*3,dtype='f')
    body.data.vertices.foreach_get('co',xyz)
    xyz=xyz.reshape(-1,3)
    x,y,z=xyz.T
    r=abs(x)
    arm=step(r,.151,.245)
    # 手套下沿和拇指需与身体完全分离。
    arm=np.where(z<.267,0.,np.where(r>.223,1.,0.)*(1-step(z,.50,.595))+arm*step(z,.50,.595))
    hand=1-step(z+.36*(y+.041),.426,.517)
    fore=step((r-.288)*.72+(.565-z)*.69,-.066,.06)
    leg=(1-arm)*(1-step(z-.43*(r-.105),.324,.50))*step(r,.001,.015+.081*step(z,.224,.298))
    foot=1-step(z+.45*np.minimum(y+.035,0),.17,.253)
    shin=1-step(z,.220,.350)
    spine=step(z,.401,.554)
    torso=1-leg-arm
    names=['Hips','Spine']
    cols=[torso*(1-spine),torso*spine]
    for s,label in [(-1,'L'),(1,'R')]:
        for name,col in [('UpperArm',arm*(1-fore)),('Forearm',arm*fore*(1-hand)),('Hand',arm*fore*hand),
                         ('Thigh',leg*(1-shin)),('Shin',leg*shin*(1-foot)),('Foot',leg*shin*foot)]:
            names.append(label+name)
            cols.append(np.where(s*x>0,col,0))
    weights=np.array(cols,dtype='f').T.copy()
    edges=np.empty(len(body.data.edges)*2,dtype=np.int32)
    body.data.edges.foreach_get('vertices',edges)
    e=edges.reshape(-1,2)
    a,b=np.vstack((e,e[:,::-1])).T
    counts=np.bincount(a)
    for _ in range(42):
        for w in weights.T:
            w[:]=.25*w+.75*np.bincount(a,weights=w[b],minlength=len(w))/counts
    ids=np.argsort(-weights,axis=1)[:,:4]
    def assign(i,vertex):
        v={names[j]:float(weights[i,j]) for j in ids[i] if weights[i,j]>.0001}
        return {k:w/sum(v.values()) for k,w in v.items()}
    bind(body,rig,assign)
    return xyz[(x>0)&(z<.08)]


def rotate(axis,angle):
    return Matrix.Rotation(math.radians(angle),4,axis)


def pivot(p,R):
    return Matrix.Translation(Vector(p)) @ R @ Matrix.Translation(-Vector(p))


def cycle(samples,phase):
    t=(phase%1)*len(samples)
    k=int(t)
    a,b,c,d=[samples[(k+i)%len(samples)] for i in (-1,0,1,2)]
    u=t-k
    return b+.5*u*((c-a)+u*((2*a-5*b+4*c-d)+u*(3*(b-c)+d-a)))


def posture(t,mode,sole):
    run=mode=='run'
    sn=math.sin(t*math.tau)
    yaw=7*math.cos(math.tau*(t+.105)) if run else 0
    spine=pivot((0,0,.405),rotate('Z',-yaw) @ rotate('X',8 if run else 0))
    # 头部作为一个刚体，跟随脊柱的小幅前倾；站姿只调整四肢，保留方块头的格内中心。
    head=spine@pivot((0,0,.74),rotate('Z',yaw*.83) @ rotate('X',(-3+1.8*math.sin(2*math.tau*t)) if run else 0))
    transforms={'Hips':Matrix.Identity(4),'Spine':spine,'Head':head}
    contacts=[]
    for s,label in [(-1,'L'),(1,'R')]:
        phase=t+(.5 if s<0 else 0)
        shoulder,elbow,wrist=rest_chains(s)['arm']
        hip,knee,ankle=rest_chains(s)['leg']
        if run:
            thigh=cycle([-26,-12,13,30,38,4,-41,-58],phase)
            shin=cycle([2,26,36,58,90,107,56,-10],phase)
            boot=cycle([-3,0,9,24,37,41,10,-17],phase)
            upper=cycle([49,22,-13,-38,-36,-9,27,56],phase)
            lower=cycle([58,17,-34,-52,-47,-29,12,46],phase)
            hand=lower-5
            flare=10+5*math.cos(math.tau*(phase+.1))**2
        else:
            # 绑定姿势保持放松。待发时从肩外展再向前送，屈肘让拳套朝向行进方向。
            thigh=shin=boot=0
            flare,upper,lower,hand=24,-22,-35,-29
        a=spine @ pivot(shoulder,rotate('X',upper) @ rotate('Y',-s*flare))
        b=a @ pivot(elbow,rotate('X',lower-upper))
        h=b @ pivot(wrist,rotate('X',hand-lower))
        f=pivot(hip,rotate('X',thigh))
        g=f @ pivot(knee,rotate('X',shin-thigh))
        shoe=g @ pivot(ankle,rotate('X',boot-shin))
        for part,M in zip(('UpperArm','Forearm','Hand','Thigh','Shin','Foot'),(a,b,h,f,g,shoe)):
            transforms[label+part]=M
        row=np.asarray(shoe)[2]
        contacts.append(float((sole @ row[:3]).min()+row[3]))
    # 用脚底曲面求实际触地。支撑期压低重心，蹬伸后进入腾空期。
    height=-min(contacts)
    if run:
        height=max(height,cycle([-.028,-.030,-.007,.073,-.028,-.030,-.007,.073],t))
    shift=Matrix.Translation((.014*sn if run else 0,0,height if mode!='stand' else 0))
    result={name:shift@M for name,M in transforms.items()}
    result['Root']=Matrix.Identity(4)
    return result


def animate(rig,sole):
    scene=bpy.context.scene
    scene.render.fps=36
    scene.frame_start,scene.frame_end=0,25
    bindposes={b.name:b.matrix_local.copy() for b in rig.data.bones}
    track=[('stand',0)]+[('run',i/24) for i in range(25)]
    for frame,(mode,time) in enumerate(track):
        motion=posture(time,mode,sole)
        for bone in rig.pose.bones:
            n=bone.name
            parent=motion[bone.parent.name] if bone.parent else Matrix.Identity(4)
            local=bindposes[n].inverted() @ parent.inverted() @ motion[n] @ bindposes[n]
            bone.rotation_mode='QUATERNION'
            bone.matrix_basis=local
            for path in ('location','rotation_quaternion','scale'):
                bone.keyframe_insert(data_path=path,frame=frame,group=n)
    action=rig.animation_data.action
    action.name='StandRun'
    for curve in action.fcurves:
        for key in curve.keyframe_points: key.interpolation='LINEAR'
    scene.frame_set(0)
    bpy.context.view_layer.update()


def build():
    from sculpt import build as sculpt
    sculpt()
    head=bpy.data.objects['Head']
    body=bpy.data.objects['Body']
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active=head
    head.select_set(True)
    for mod in list(head.modifiers): bpy.ops.object.modifier_apply(modifier=mod.name)
    head.select_set(False)
    rig=create_rig(None)
    bind(head,rig,lambda i,v:{'Head':1.})
    sole=skin(body,rig)
    animate(rig,sole)
