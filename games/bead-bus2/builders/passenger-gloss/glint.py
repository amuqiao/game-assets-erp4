"""仅给关卡使用的固定镜面光。图集中每个头顶共用相同的柔光箱与亮点。"""
import numpy as np


def glint():
    # 以 4 倍采样模拟弧形边角上两条窄灯的反射，亮斑位于主识色面之外。
    y,x=(np.mgrid[:240,:192]+.5)/4-.5
    x=23.5+(x-23.5)*46/40
    def soft(u,v): return np.exp(-.5*(u*u+v*v))
    def arc(u,length,v,width):
        return np.exp(-.5*((u/length)**4+(v/width)**2))
    # 柔和天光，亮边从上沿向左侧转折。
    top=y-6.8-.018*(x-17)**2
    side=x-3.5-.014*(y-17)**2
    light=.13*arc(x-13,6.6,top,.73)+.052*arc(x-17,10,top,1.9)
    light+=.12*arc(y-13,4.7,side,.72)+.04*arc(y-18,8,side,1.5)
    light+=.21*soft((x-6.2)/1.35,(y-9.4)/1.25)
    # 右下倒角处的主高光。一个短反射，避免大面积涂白。
    u=x-40.5
    v=y-35.1
    light+=.48*arc(.63*u-.776*v,1.76,.776*u+.63*v,.92)
    light+=.12*soft(u/2.25,v/2.65)
    light+=.06*arc(y-25,8,x-44+.021*(y-24)**2,.64)
    light*=np.clip(np.maximum(np.abs(x-23)-12,np.abs(y-18.5)-8.5)/2,0,1)
    mask=light.reshape(60,4,48,4).mean(axis=(1,3))
    # 降采样后再清空识色面，防止边界的半个采样点改变原色。
    mask[10:28,11:36]=0
    return np.clip(mask,0,1)
