import * as T from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { studyRig, tileSpan } from "./study.js";

// 同一模型的八个取样点驱动所有审阅页。工作台的冲刺展姿单独放在闭环重复帧之后。
export async function sceneFor(asset, canvas) {
  const { scene: model, animations } = await new GLTFLoader().loadAsync(asset.model);
  const clip = animations[0],
    times = clip?.tracks[0]?.times;
  const count = asset.sprint ?? times?.length;
  if (!times || ![10, 26].includes(count) || times.length !== count + (asset.sprint ? 1 : 0))
    throw Error("无法识别模型的站姿和跑步周期");
  const mixer = new T.AnimationMixer(model);
  const action = mixer.clipAction(clip).play();
  // 逐帧取样，避免循环播放器把最后的展姿映射回站姿。
  action.paused = true;
  function sample(index) {
    action.time = times[index];
    mixer.update(0);
  }
  const scene = new T.Scene();
  const key = new T.DirectionalLight(0xfff2dc, 2.2);
  key.position.set(3, 5, 4);
  const rim = new T.DirectionalLight(0xd7f1ff, 2);
  rim.position.set(-3, 3, -3);
  const bones = new T.SkeletonHelper(model);
  bones.material.depthTest = false;
  bones.material.transparent = true;
  bones.renderOrder = 10;
  scene.add(model, new T.HemisphereLight(0xffffff, 0xbecad3, 1.7), key, rim, bones);
  const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.autoClear = false;
  renderer.setClearColor(0x000000, 0);
  const solid = new T.MeshStandardMaterial();
  const shadow = new T.MeshBasicMaterial({ color: 0x153537 });
  const parts = [];
  model.traverse((o) => {
    if (o.isMesh) parts.push({ mesh: o, head: o.name.startsWith("Head") });
  });
  if (!parts.some((p) => p.head) || !parts.some((p) => !p.head)) throw Error("模型缺少头部或身体");
  let restBody;
  const ortho = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 30);
  const lens = new T.PerspectiveCamera(18, 1, 0.1, 30);
  let rig;
  function draw(s, w, h) {
    if (!s.study) return render(s, w, h);
    rig ??= studyRig(model);
    try {
      return render(s, w, h);
    } finally {
      rig.restore();
    }
  }
  function render(s, w, h) {
    if (canvas.width !== w || canvas.height !== h) renderer.setSize(w, h, false);
    const size = s.studyTile ? tileSpan : (2.32 / s.zoom) * Math.max(1, h / w);
    const aspect = w / h;
    const camera = s.projection === "perspective" ? lens : ortho;
    lens.aspect = aspect;
    ortho.top = size / 2;
    ortho.bottom = -size / 2;
    ortho.right = (size * aspect) / 2;
    ortho.left = -ortho.right;
    camera.updateProjectionMatrix();
    sample(s.pose === "stand" ? 0 : s.pose === "sprint" ? asset.sprint : 1 + ((s.frame - 1) * (count - 2)) / 8);
    if (s.study) rig.apply(s.study, s.pose === "stand");
    bones.visible = Boolean(s.bones);
    solid.color.set(s.study ? "#d8dbd9" : s.surface === "clay" ? "#f7f6f2" : s.color);
    solid.roughness = s.surface === "clay" ? 0.68 : s.roughness;
    // 直接显示 GLB 实际三角拓扑，保持原有骨骼变形；不以包围盒或辅助线代替。
    solid.wireframe = s.surface === "wire";
    key.intensity = s.light;
    for (const { mesh, head } of parts) {
      mesh.material = s.surface === "silhouette" ? shadow : solid;
      mesh.visible = !head || s.showHead !== 0;
    }
    const yaw = T.MathUtils.degToRad(s.yaw);
    // 仰角从水平面起算。分层仅改变两次投影的取景中心，不移动模型或骨骼。
    function pass(angle, center, shift, vertical = 1) {
      if (s.studyCamera) {
        ortho.top = size / (2 * vertical);
        ortho.bottom = -ortho.top;
        ortho.updateProjectionMatrix();
      }
      const e = T.MathUtils.degToRad(angle);
      const dir = new T.Vector3(Math.sin(yaw) * Math.cos(e), Math.sin(e), Math.cos(yaw) * Math.cos(e));
      const up = new T.Vector3(-Math.sin(yaw) * Math.sin(e), Math.cos(e), -Math.cos(yaw) * Math.sin(e));
      const target = center.addScaledVector(up, -shift);
      camera.position.copy(target).addScaledVector(dir, size / 2 / Math.tan(Math.PI / 20));
      camera.lookAt(target);
      renderer.render(scene, camera);
    }
    renderer.clear();
    // 直接使用 GLB 的身体顶点，排除肩部姿势和蒙皮变形对轮廓的影响。
    if (s.pose === "rest") {
      if (!restBody) {
        const body = model.getObjectByName("Body");
        restBody = new T.Mesh(body.geometry, solid);
        restBody.applyMatrix4(body.bindMatrix);
        scene.add(restBody);
      }
      model.visible = false;
      restBody.visible = true;
      restBody.material = s.surface === "silhouette" ? shadow : solid;
      pass(s.head, new T.Vector3(0, 0.4, 0), 0);
      restBody.visible = false;
      model.visible = true;
    } else if (s.studyCamera && s.study.angle) {
      pass(s.study.angle, rig.center.clone(), 0.14);
    } else if (s.studyCamera) {
      // 对齐默认款烘焙的两次正交取景。跑姿只动身体，顶面复用站姿。
      for (const { mesh, head } of parts) mesh.visible = !head;
      pass(68, new T.Vector3(0, 1.22, 0), 0, 1 / 1.04);
      if (s.showHead !== 0) {
        renderer.clearDepth();
        if (s.pose === "run") sample(0);
        for (const { mesh, head } of parts) mesh.visible = head;
        pass(85, new T.Vector3(0, 1.34, 0.179), 0, 46 / (40 * 1.04));
      }
    } else if (s.mode === "split") {
      for (const { mesh, head } of parts) mesh.visible = !head;
      pass(s.body, new T.Vector3(0, 0.36, 0), 0.1 - s.offset);
      renderer.clearDepth();
      if (s.showHead !== 0) {
        for (const { mesh, head } of parts) mesh.visible = head;
        pass(s.head, new T.Vector3(0, 1.22, 0.043), 0.1);
      }
      for (const { mesh, head } of parts) mesh.visible = !head || s.showHead !== 0;
    } else if (s.focus === "arm") {
      const joints = ["LUpperArm", "LForearm", "LHand"].map((name) => model.getObjectByName(name));
      if (joints.some((joint) => !joint)) throw Error("手臂近景缺少近侧骨骼");
      model.updateMatrixWorld(true);
      const center = new T.Box3()
        .setFromPoints(joints.map((joint) => joint.getWorldPosition(new T.Vector3())))
        .getCenter(new T.Vector3());
      pass(s.head, center, 0);
    } else pass(s.head, new T.Vector3(0, s.focus === "body" ? 0.4 : 0.85, 0), 0);
    return size;
  }
  return Object.assign(draw, { canvas });
}
