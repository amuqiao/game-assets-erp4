"""用已封存的小旅客制作包试形。只输出工作台白模和灰度对照图，不生成交付收据。"""

import sys
from pathlib import Path

import bpy
import numpy as np

sys.dont_write_bytecode = True
sys.path.insert(0, "/opt/erp4/package")
import bake
import rig
import sculpt
from sculpt import ell, smooth, stroke

# 头宽为 1。腹部横半径、前后半径、中心高度、腿长系数、踝间距的一半、鞋宽及鞋长系数。
profiles = {
    "B": (0.236, 0.208, 0.438, 0.78, 0.124, 0.83, 0.77),
    "C": (0.263, 0.231, 0.407, 0.67, 0.113, 0.76, 0.70),
}
variant = sys.argv[sys.argv.index("--") + 1]
waist, depth, height, leg, stance, width, length = profiles[variant]
output = Path("/review")


def chains(side):
    return {
        "arm": ((side * 0.184, -0.01, 0.638), (side * 0.310, 0.016, 0.565), (side * 0.357, -0.042, 0.47)),
        "leg": (
            (side * 0.092, 0.003, 0.410 * leg),
            (side * stance, 0.004, 0.292 * leg),
            (side * stance, 0.01, 0.164 * leg),
        ),
    }


def upper_fields(x, y, z):
    # 一条连续胸腹曲面承接髋部，收住后腰，腹部前凸。
    torso = ell(x, y + 0.015, z - 0.59, 0.192, 0.162, 0.194)
    belly = ell(x, y + 0.026, z - height, waist, depth, 0.214)
    torso = smooth(torso, belly, 0.068)
    arm = stroke(
        x,
        y,
        z,
        [
            (0.143, -0.01, 0.622, 0.084),
            (0.234, 0.008, 0.607, 0.077),
            (0.300, 0.014, 0.565, 0.069),
            (0.339, -0.005, 0.52, 0.063),
            (0.358, -0.042, 0.467, 0.060),
        ],
        0.015,
    )
    glove = ell(x - 0.367, y + 0.095, z - 0.415, 0.085, 0.095, 0.092, 2.4)
    thumb = ell(x - 0.306, y + 0.15, z - 0.432, 0.036, 0.046, 0.052)
    arm = smooth(arm, smooth(glove, thumb, 0.013), 0.021)
    return torso, arm


def body_field(x, y, z):
    # 还原 shell 的纵向采样系数，用和骨架相同的坐标造型。
    x, z = np.abs(x), z * 1.10
    torso, arm = upper_fields(x, y, z)
    torso = smooth(torso, arm, 0.032)
    # 保留鞋口、脚背和上翘鞋尖。只缩短腿和鞋的前伸量，脚底仍在地面。
    thigh, knee, ankle = chains(1)["leg"]
    limb = stroke(x, y, z, [(*thigh, 0.093), (*knee, 0.074), (*ankle, 0.064)], 0.015)
    u, v, w = (x - stance) / width, (y - 0.01) / length, z / width
    heel = ell(u, v, w - 0.109, 0.105, 0.112, 0.134, 2.65)
    upper = ell(u, v + 0.072, w - 0.077, 0.111, 0.156, 0.125, 2.36)
    toe = ell(u, v + 0.151, w - 0.063, 0.118, 0.119, 0.110, 2.23)
    shoe = smooth(smooth(heel, upper, 0.044), toe, 0.033)
    sole = w - 0.019 * np.maximum(0, (-v - 0.18) / 0.117) ** 2
    shoe = -smooth(-shoe, sole, 0.022)
    return smooth(torso, smooth(limb, shoe * width, 0.016), 0.034)


def skin(body, skeleton):
    # 肩、髋的权重过渡随新轮廓移动，腹部不能跟着大腿摆动。
    xyz = np.empty(len(body.data.vertices) * 3, dtype="f")
    body.data.vertices.foreach_get("co", xyz)
    xyz = xyz.reshape(-1, 3)
    x, y, z = xyz.T.astype(float)
    r = abs(x)
    step = rig.step
    # 由两段曲面的距离判别归属，避免把内收的拇指误绑到肚子上。
    trunk, sleeve = upper_fields(r, y, z)
    arm = step(trunk - sleeve, -0.056, 0.062) * step(r, 0.126, 0.218) * step(z, 0.255, 0.315)
    elbow = step(0.72 * (r - 0.31) + 0.69 * (0.565 - z), -0.065, 0.06)
    hand = 1 - step(z + 0.36 * (y + 0.042), 0.43, 0.51)
    thigh = (1 - arm) * (1 - step(z, 0.235 * leg, 0.42 * leg)) * step(r, 0.006, 0.056)
    shin = 1 - step(z, 0.22 * leg, 0.350 * leg)
    shoe = 1 - step(z + 0.4 * np.minimum(y + 0.03, 0), 0.17 * leg, 0.253 * leg)
    spine = step(z, 0.395, 0.555)
    torso = 1 - arm - thigh
    weights = np.stack(
        (
            torso * (1 - spine),
            torso * spine,
            arm * (1 - elbow),
            arm * elbow * (1 - hand),
            arm * elbow * hand,
            thigh * (1 - shin),
            thigh * shin * (1 - shoe),
            thigh * shin * shoe,
        ),
        axis=1,
    )
    assert np.allclose(weights.sum(axis=1), 1) and weights.min() >= -1e-9
    # 沿网格边平滑关节，不把隔着空隙的两块表面混在一起。
    edges = np.empty(len(body.data.edges) * 2, dtype=np.int32)
    body.data.edges.foreach_get("vertices", edges)
    edges = edges.reshape(-1, 2)
    a, b = np.vstack((edges, edges[:, ::-1])).T
    counts = np.bincount(a)
    for _ in range(26):
        for w in weights.T:
            w[:] = 0.25 * w + 0.75 * np.bincount(a, weights=w[b], minlength=len(w)) / counts
    ids = np.argsort(-weights, axis=1)[:, :4]

    def assign(i, vertex):
        side = "L" if vertex.x < 0 else "R"
        names = (
            "Hips",
            "Spine",
            side + "UpperArm",
            side + "Forearm",
            side + "Hand",
            side + "Thigh",
            side + "Shin",
            side + "Foot",
        )
        selected = {names[j]: float(weights[i, j]) for j in ids[i] if weights[i, j] > 0.0001}
        total = sum(selected.values())
        return {name: w / total for name, w in selected.items()}

    rig.bind(body, skeleton, assign)
    return xyz[(x > 0) & (z < 0.065)]


sculpt.form = body_field
rig.rest_chains = chains
rig.skin = skin
bpy.ops.wm.read_factory_settings(use_empty=True)
rig.build()
file = str(output / (variant + ".glb"))
bpy.ops.export_scene.gltf(
    filepath=file,
    export_format="GLB",
    export_apply=True,
    export_skins=True,
    export_animations=True,
    export_animation_mode="SCENE",
    export_anim_scene_split_object=False,
    export_frame_range=True,
    export_force_sampling=True,
    export_optimize_animation_size=False,
    export_yup=True,
    export_cameras=False,
    export_lights=False,
    export_extras=True,
    export_original_specular=False,
)
# 与 A 走同一相机和灰度材质，重读导出的骨骼动画，避免白模预览和图集各取一份。
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.scene.render.fps = 36
bpy.ops.import_scene.gltf(filepath=file)
bake.render("DRIVE", output)
(output / "image.png").replace(output / (variant + ".png"))
(output / "pose.png").unlink()
