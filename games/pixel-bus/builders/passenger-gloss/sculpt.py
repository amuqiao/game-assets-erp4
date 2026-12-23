"""用连续距离场生成小旅客的身体，方块头独立绑定。"""
import bpy
import numpy as np
from mathutils import Vector
from math import radians
from itertools import product

def smooth(a,b,k):
    t=np.maximum(k-np.abs(a-b),0)
    return np.minimum(a,b)-t*t*(.25/k)

def ell(x,y,z,rx,ry,rz,n=2.0):
    return ((np.abs(x/rx)**n+np.abs(y/ry)**n+np.abs(z/rz)**n)**(1/n)-1)*min(rx,ry,rz)

def stroke(x,y,z,profile,k):
    prev=profile[0]
    d=2.
    for cur in profile[1:]:
        a,b,c,r=prev
        u,v,w,dr=(p-q for p,q in zip(cur,prev))
        t=np.clip(((x-a)*u+(y-b)*v+(z-c)*w)/(u*u+v*v+w*w),0,1)
        q=np.sqrt((x-a-t*u)**2+(y-b-t*v)**2+(z-c-t*w)**2)-r-t*dr
        d=smooth(d,q,k)
        prev=cur
    return d

def form(x,y,z):
    # 胸部略前探，圆腹承接臀部，后腰轻收。
    x=np.abs(x)
    d=ell(x,y+.023,z-.563,.183,.157,.188)
    d=smooth(d,ell(x,y+.048,z-.434,.159,.153,.157),.067)
    d=smooth(d,ell(x,y-.012,z-.384,.175,.151,.132),.064)
    d=smooth(d,ell(x,y+.045,z-.681,.127,.118,.096),.044)
    # 肩头向外展开，肘部后收，再向前垂落。
    # 一段圆弧从斜肩走到腕部，肘窝只由方向和半径过渡形成。
    arc=[]
    for t in np.linspace(0,1,14):
        f=1-t
        arc.append((.137*f**2+.580*t*f+.35*t**2,
                    -.018*f**3+.118*t*f**2+.055*t*t*f-.045*t**3,
                    .591*f**2+1.126*t*f+.409*t**2,
                    .082-.018*t))
    arm=stroke(x,y,z,arc,.001)
    d=smooth(d,arm,.046)
    # 收拳时拇指贴合内侧，拳面沿手腕自然向前转。
    u=x-.36
    v=y+.095
    w=z-.372
    fist=ell(u+.10*w,v*.87-w*.49,v*.49+w*.87,.096,.099,.101,2.48)
    thumb=ell(u+.070+.21*(w-.022),v+.079,w-.022,.043,.05,.059)
    fist=smooth(fist,thumb,.012)
    d=smooth(d,fist,.016)
    # 大腿根以较宽的过渡融入骨盆。
    leg=stroke(x,y,z,[(.099,.009,.367,.098),(.127,.003,.276,.084),(.144,.016,.183,.071),(.153,.014,.126,.074)],.015)
    d=smooth(d,leg,.036)
    # 脚向外撇。后跟、脚背、鞋尖沿同一个包络连续变化，鞋底由平切收边形成。
    u=(x-.154)*.985+(y-.012)*.174
    v=-(x-.154)*.174+(y-.012)*.985
    heel=ell(u,v,z-.105,.105,.112,.124,2.65)
    vamp=ell(u,v+.072,z-.073,.111,.156,.118,2.36)
    toe=ell(u,v+.151,z-.062,.118,.119,.107,2.23)
    boot=smooth(smooth(heel,vamp,.044),toe,.033)
    floor=z-.019*np.maximum(0,(-v-.18)/.117)**2
    boot+=.005*np.exp(-((floor-.034)/.007)**2)
    boot=-smooth(-boot,floor,.022)
    return smooth(d,boot,.014)

def shell():
    # 只在穿过等值面的格子生成顶点。相邻四格共享一个面。
    step=.00625
    start=np.array([-.475,-.37,-.042])
    shape=(153,103,149)
    x,y,z=np.ogrid[tuple(slice(n) for n in shape)]
    d=form(x.astype('f')*step+start[0],y.astype('f')*step+start[1],(z.astype('f')*step+start[2])/1.10)
    inside=d<0
    for i in range(3): assert not (inside.take(0,i).any() or inside.take(-1,i).any())
    pos=np.zeros((*shape,3))
    count=np.zeros(shape,dtype=int)
    loops=[]
    for axis in range(3):
        e=np.eye(3,dtype=int)
        i,j,k=e[axis],e[(axis+1)%3],e[(axis+2)%3]
        ids=np.argwhere(inside!=np.roll(inside,-1,axis=axis))
        a,b=d[tuple(ids.T)],d[tuple((ids+i).T)]
        p=ids+i*(a/(a-b))[:,None]
        q=np.array([ids,ids-j,ids-j-k,ids-k]).transpose(1,0,2)
        for corners in q.transpose(1,0,2):
            pos[tuple(corners.T)]+=p
            count[tuple(corners.T)]+=1
        q[a>0]=q[a>0,::-1]
        loops.append(q)
    mask=count>0
    indices=np.full(shape,-1)
    indices[mask]=np.arange(mask.sum())
    vertices=pos[mask]/count[mask,None]*step+start
    faces=indices[tuple(np.concatenate(loops).transpose(2,0,1))]
    mesh=bpy.data.meshes.new('Clay')
    mesh.from_pydata(vertices.tolist(),[],faces.tolist())
    mesh.update()
    body=bpy.data.objects.new('Body',mesh)
    bpy.context.collection.objects.link(body)
    bpy.context.view_layer.objects.active=body
    m=body.modifiers.new('Polish','SMOOTH')
    m.factor=.57
    m.iterations=4
    bpy.ops.object.modifier_apply(modifier=m.name)
    return body

def build():
    clay=bpy.data.materials.new('Porcelain')
    clay.use_nodes=True
    shader=clay.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value=(.76,.76,.76,1)
    shader.inputs['Roughness'].default_value=.54
    body=shell()
    bpy.ops.mesh.primitive_cube_add(location=(0,-.043,1.22))
    head=bpy.context.object
    head.name='Head'
    head.scale=(.5,.42,.48)
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    b=head.modifiers.new('Corners','BEVEL')
    b.width=.115
    b.segments=10
    b.harden_normals=True
    head.modifiers.new('Weighted','WEIGHTED_NORMAL').keep_sharp=True
    for obj in (head,body):
        obj.data.materials.append(clay)
        for face in obj.data.polygons: face.use_smooth=True
