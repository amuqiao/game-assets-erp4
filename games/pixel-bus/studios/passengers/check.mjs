import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { basename, resolve, sep } from "node:path";
import { chromium } from "playwright";
import { PNG } from "pngjs";
import { AnimationMixer, Box3, DoubleSide, Mesh, MeshBasicMaterial, Quaternion, Raycaster, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { GAME_ID } from "../../src/shared/game.ts";

const root = resolve(import.meta.dirname, "../../../../apps/web/studios", GAME_ID, basename(import.meta.dirname));
const assets = JSON.parse(readFileSync(resolve(root, "assets.json")));

// 以原版肩腕中心线为统一量尺，在三个旧接点及其两侧等距处测量原网格的半厚。
// GLB 用 Y 向上，Blender 的 (x, y, z) 对应 (x, z, -y)。
function armProfile(geometry) {
  const path = [
    [0.16, 0, 0.644],
    [0.242, 0.021, 0.617],
    [0.307, 0.027, 0.557],
    [0.351, 0.004, 0.504],
    [0.382, -0.049, 0.456],
  ].map(([x, y, z]) => new Vector3(x, z, -y));
  const mesh = new Mesh(geometry, new MeshBasicMaterial({ side: DoubleSide }));
  return [1, 2, 3].map((i) => {
    const center = path[i];
    const a = path[i - 1].clone().sub(center).normalize();
    const b = path[i + 1].clone().sub(center).normalize();
    const normal = new Vector3().crossVectors(a, b).normalize();
    function radius(point) {
      const distances = [1, -1].map((sign) => {
        const ray = new Raycaster(point, normal.clone().multiplyScalar(sign));
        return ray.intersectObject(mesh)[0].distance;
      });
      return (distances[0] + distances[1]) / 2;
    }
    const sides = [a, b].map((v) => radius(center.clone().addScaledVector(v, 0.028)));
    return radius(center) / ((sides[0] + sides[1]) / 2) - 1;
  });
}

const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
const errors = [];
try {
  const page = await browser.newPage({
    viewport: { width: 1200, height: 880 },
    permissions: ["clipboard-read", "clipboard-write"],
  });
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  // 从刚构建的文件直接应答，不依赖本机编辑器或固定端口。
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    const path = resolve(root, "." + url.pathname);
    if (url.origin !== "https://studio.test" || !path.startsWith(root + sep)) return route.abort();
    await route.fulfill({ path });
  });
  async function ready() {
    await page.waitForSelector("body[data-loaded],main[role=alert]", { timeout: 15000 });
    assert.equal(await page.locator("[role=alert]").count(), 0, await page.locator("main").innerText());
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), page.url());
    assert.deepEqual(errors, []);
  }
  async function open(file) {
    await page.goto("https://studio.test/" + file);
    await ready();
  }
  const button = (name) => page.getByRole("button", { name, exact: true });
  const expectParam = (key, value) => page.waitForURL((url) => url.searchParams.get(key) === value, { timeout: 3000 });
  const canvas = page.locator(".stage canvas").first();
  const pixels = () => canvas.evaluate((c) => c.toDataURL());
  for (const [skin, batch] of Object.entries(assets)) {
    const suffix = "?skin=" + skin + (batch.candidate ? "&version=both" : "");
    const count = batch.candidate ? 2 : 1;
    await open("index.html" + suffix);
    assert.equal(await page.locator(".stage").count(), count);
    const before = await pixels();
    await button("侧面").click();
    await page.waitForFunction((url) => document.querySelector(".stage canvas").toDataURL() !== url, before);
    await page.getByRole("link", { name: "动作", exact: true }).click();
    await ready();
    assert.equal(await page.locator("[name=yaw]").inputValue(), "90");
    assert.equal(await page.locator("[name=head]").inputValue(), "0");
    await open("motion.html" + suffix + "&pose=run&play=0&frame=8");
    const pose = await pixels();
    await button("下一帧").click();
    await expectParam("frame", "1");
    await page.waitForFunction((url) => document.querySelector(".stage canvas").toDataURL() !== url, pose);
    await page.getByLabel("显示骨骼").check();
    await expectParam("bones", "1");
    await button("播放").click();
    await page.waitForFunction(() => document.querySelector(".playback output").textContent !== "1 / 8");
    await button("暂停").click();
    await open("camera.html" + suffix + "&head=80&body=62");
    assert.equal(await page.locator(".proof canvas").count(), 2 * count);
    assert.equal(await page.locator(".presets canvas").count(), 4 * count);
    for (const thumb of await page.locator(".presets canvas").all()) {
      const [corner, center] = await thumb.evaluate((c) =>
        [0, 75].map((i) => c.getContext("2d").getImageData(i, i, 1, 1).data[3]),
      );
      assert.equal(corner, 0);
      assert.ok(center > 200);
    }
    // 隐藏头部只改变实时模型，正式图集仍然保留完整角色。
    const full = await pixels();
    const baked = await page
      .locator(".proof canvas")
      .first()
      .evaluate((c) => c.toDataURL());
    await page.getByLabel("显示头部", { exact: true }).uncheck();
    await expectParam("showHead", "0");
    await page.waitForFunction((url) => document.querySelector(".stage canvas").toDataURL() !== url, full);
    assert.equal(
      await page
        .locator(".proof canvas")
        .first()
        .evaluate((c) => c.toDataURL()),
      baked,
    );
    await page.reload();
    await ready();
    assert.equal(await page.getByLabel("显示头部", { exact: true }).isChecked(), false);
    await page.getByLabel("显示头部", { exact: true }).check();
    await page.locator("[name=body]").evaluate((el) => {
      for (let i = 0; i < 180; i++) {
        el.value = String(i % 90);
        el.dispatchEvent(new Event("input"));
      }
      el.value = "62";
      el.dispatchEvent(new Event("input"));
    });
    await page.locator("[name=body]").press("ArrowRight");
    await button("复制链接").click();
    const url = await page.evaluate(() => navigator.clipboard.readText());
    assert.equal(new URL(url).searchParams.get("body"), "63");
    await expectParam("body", "63");
    assert.equal(url, page.url());
    await page.goto(url);
    await ready();
    assert.equal(await page.locator("[name=body]").inputValue(), "63");
    await button("85°").click();
    await expectParam("mode", "whole");
    await button("跑步").click();
    await button("68°").click();
    await expectParam("head", "68");
    assert.equal(await button("正交").getAttribute("aria-pressed"), "true");
    assert.equal(await button("站立").getAttribute("aria-pressed"), "true");
    await button("60°").click();
    await expectParam("head", "60");
    await button("恢复默认").click();
    await page.waitForURL((u) => !u.searchParams.has("head"));
    await ready();
    await open("material.html" + suffix);
    await page.locator("[name=roughness]").press("ArrowRight");
    await expectParam("roughness", "0.33");
    await open("level.html" + suffix + "&levelPlay=0&levelFrame=0");
    await page.locator("#level-next").click();
    await expectParam("levelFrame", "1");
    await page.locator("[data-level-pattern=sprout]").click();
    await expectParam("levelPattern", "sprout");
    await page.getByRole("link", { name: "密排材质 A–D →" }).click();
    await ready();
    // 第 2 关连续白色区域，按实际 2× 格距横穿两颗头。避免透明黑再次压暗交界。
    const boards = page.locator("[data-board]");
    const seams = await boards.evaluateAll((canvases) =>
      canvases.map((canvas) => {
        const c = canvas.getContext("2d");
        const gray = (x) => c.getImageData(x, 245, 1, 1).data[0];
        return [gray(117), Math.min(...[123, 124, 125, 126, 127, 128, 129].map(gray)), gray(135)];
      }),
    );
    assert.equal(seams.length, 4);
    for (const [left, seam, right] of seams) {
      assert.deepEqual([left, right], [255, 255]);
      assert.ok(seam < 249, "adjacent passengers must remain distinguishable");
    }
    assert.ok(seams[1][1] > seams[0][1] + 25 && seams[3][1] > 178, JSON.stringify(seams));
    const board = boards.last();
    const snapshot = () => board.evaluate((c) => c.toDataURL());
    const original = await snapshot();
    for (const cover of ["1.05", "1.1"]) {
      await page.selectOption("#finish-cover", cover);
      assert.notEqual(await snapshot(), original);
    }
    if (batch.baseline.dome) {
      const game = await snapshot();
      await page.selectOption("#finish-head", "dome");
      assert.notEqual(await snapshot(), game);
      await expectParam("headModel", "dome");
    }
    for (const art of ["1", "3", "4"]) {
      await page.selectOption("#finish-art", art);
      await expectParam("art", art);
      if (art === "1") {
        await page.locator(".finish-geometry summary").click();
        assert.match(await page.locator("#finish-size").textContent(), /17 × 18 格 · 列距 18.45/);
        const comparison = await page.locator(".finish-geometry canvas").evaluateAll((canvases) =>
          canvases.map((c) => {
            const pixel = (x, y) => [...c.getContext("2d").getImageData(x, y, 1, 1).data];
            return [pixel(80, 160), pixel(100, 400), c.toDataURL()];
          }),
        );
        for (const [empty, red] of comparison) {
          assert.deepEqual(empty, [171, 180, 191, 255]);
          assert.ok(red[0] > 160 && red[1] < 50);
        }
        assert.equal(new Set(comparison.map((sample) => sample[2])).size, 3);
      }
      assert.notEqual(await snapshot(), original);
    }
    const stand = await page
      .locator("section.finish-grid canvas")
      .first()
      .evaluate((c) => c.toDataURL());
    await button("看起跑").click();
    await page.waitForFunction(
      (url) => document.querySelector("section.finish-grid canvas").toDataURL() !== url,
      stand,
    );
    await button("回到站姿").click();
    assert.equal(
      await page
        .locator("section.finish-grid canvas")
        .first()
        .evaluate((c) => c.toDataURL()),
      stand,
    );
    await open("delivery.html" + suffix);
    assert.equal(await page.locator(".captures img").count(), Object.keys(batch.captures).length);
    assert.ok(
      await page.locator("main img").evaluateAll((imgs) => imgs.every((i) => i.complete && i.naturalWidth > 0)),
    );
    console.log("PASS", skin, count, "version(s)");
  }
  if (assets.default.variant) {
    const read = (url) => readFileSync(resolve(root, url.split("?")[0]));
    const pair = [assets.default.candidate, assets.default.variant];
    assert.equal(pair[0].hash, assets.default.baseline.hash, "Skin master must use the released body");
    const models = await Promise.all(
      pair.map((a) => new GLTFLoader().parseAsync(Uint8Array.from(read(a.model)).buffer, "")),
    );
    const [body, copy] = models.map((m) => m.scene.getObjectByName("Body"));
    assert.equal(body.skeleton.bones.length, 16);
    assert.deepEqual(
      body.skeleton.bones.map((b) => b.name),
      copy.skeleton.bones.map((b) => b.name),
    );
    for (const attr of ["position", "normal", "skinIndex", "skinWeight"])
      assert.deepEqual(body.geometry.attributes[attr].array, copy.geometry.attributes[attr].array);
    assert.deepEqual(models[0].animations[0].tracks, models[1].animations[0].tracks);
    // 关卡整肢摆动。只比较局部旋转，允许四元数翻号，末帧展姿仍可屈肘屈膝。
    const tracks = models[0].animations[0].tracks;
    for (const side of ["L", "R"]) {
      for (const joint of ["Forearm", "Hand", "Shin", "Foot"]) {
        const { values } = tracks.find((t) => t.name === side + joint + ".quaternion");
        const rest = new Quaternion().fromArray(values).normalize();
        const turn = (i) => rest.angleTo(new Quaternion().fromArray(values, i * 4).normalize());
        for (let i = 1; i <= 25; i++) assert.ok(turn(i) < 0.001, side + joint + " bends at " + i);
        if (joint === "Forearm" || joint === "Shin") assert.ok(turn(26) > 0.1);
      }
    }
    const [head, decorated] = models.map((m) => m.scene.getObjectByName("Head_1").geometry.boundingBox);
    // 整身正俯视也应看见双手，不能只靠头身分层的贴图实现。
    const mixer = new AnimationMixer(models[0].scene);
    const action = mixer.clipAction(models[0].animations[0]).play();
    action.paused = true;
    for (let i = 0; i <= 25; i++) {
      action.time = tracks[0].times[i];
      mixer.update(0);
      models[0].scene.updateMatrixWorld(true);
      const hands = new Box3().setFromObject(body, true);
      const cap = new Box3().setFromObject(models[0].scene.getObjectByName("Head_1"), true);
      assert.ok(hands.min.x < cap.min.x && hands.max.x > cap.max.x, "narrow pose at " + i);
    }
    assert.ok(decorated.max.y > head.max.y);
    assert.equal(head.max.x, decorated.max.x);
    // GLB 的正 Z 朝前。耳缘要全部落在头顶后半部。
    const positions = models[1].scene.getObjectByName("Head_1").geometry.attributes.position;
    const mid = (head.max.z + head.min.z) / 2;
    for (let i = 0; i < positions.count; i++)
      if (positions.getY(i) > head.max.y + 0.001) assert.ok(positions.getZ(i) < mid);
    for (const model of models) {
      const tracks = model.animations[0].tracks;
      assert.ok(tracks.every((track) => track.times.length === 27));
      const torso = tracks.find((track) => track.name === "Spine.quaternion");
      assert.notDeepEqual(torso.values.slice(-4), torso.values.slice(0, 4));
    }
    assert.notEqual(pair[0].portrait, pair[1].portrait);
    assert.ok(!read(pair[0].portrait).equals(read(pair[1].portrait)));
    // 在九帧原尺寸下检查密排轮廓和站姿下沿，不能让新增耳朵挤到邻格。
    const [a, b] = pair.map((asset) => {
      assert.equal(asset.headWidth, 40);
      return PNG.sync.read(read(asset.drive));
    });
    assert.deepEqual(
      a.data.filter((_, i) => i % 4 === 3),
      b.data.filter((_, i) => i % 4 === 3),
    );
    const visible = (x, y) => a.data[(y * a.width + x) * 4 + 3] >= 128;
    // 头占 4..43 列。双手要伸出头侧，跑步时同侧鞋尖和手套前后相反。
    const bottom = (frame, x) => {
      for (let y = a.height - 1; y >= 0; y--) if (visible(frame * 48 + x, y)) return y;
      return -1;
    };
    for (let frame = 0; frame <= 8; frame++) {
      const left = bottom(frame, 3),
        right = bottom(frame, 44);
      assert.ok(left >= 36 && right >= 36, "hidden hand at " + frame);
      if (frame === 0) assert.ok(bottom(frame, 2) >= 43 && bottom(frame, 45) >= 43);
      if (frame === 1 || frame === 5) {
        const stride = bottom(frame, 19) - bottom(frame, 28);
        assert.ok((frame === 1 ? -stride : stride) >= 7 && Math.abs(left - right) >= 5);
        assert.ok(stride * (left - right) < 0);
      }
    }
    assert.ok([8, 24, 39].every((x) => visible(x, 45)));
    assert.ok(visible(19, 50) && !visible(24, 50) && visible(28, 50));
    await open("index.html");
    const labels = () => page.locator(".stage strong").allTextContents();
    assert.deepEqual(await labels(), ["默认款"]);
    await page.locator('#skins a[href*="version=pair"]').click();
    await ready();
    assert.deepEqual(
      await labels(),
      pair.map((v) => v.label),
    );
    await button("腾空冲刺").click();
    await expectParam("pose", "sprint");
    assert.equal(await page.locator("[name=yaw]").inputValue(), "-65");
    assert.equal(await page.locator(".playback").isVisible(), false);
    const sprint = await pixels();
    await button("站立").click();
    await page.waitForFunction((url) => document.querySelector(".stage canvas").toDataURL() !== url, sprint);
    await button("腾空冲刺").click();
    await page.locator('#skins a[href*="version=variant"]').click();
    await ready();
    assert.deepEqual(await labels(), [pair[1].label]);
    assert.equal(await button("腾空冲刺").getAttribute("aria-pressed"), "true");
    await page.getByRole("link", { name: "游戏内圆耳小猫", exact: true }).click();
    await ready();
    await expectParam("version", "baseline");
    await expectParam("pose", "sprint");
    assert.equal(await button("腾空冲刺").getAttribute("aria-pressed"), "true");
    assert.deepEqual(await labels(), ["游戏内圆耳小猫"]);
    await open("delivery.html?version=pair");
    assert.deepEqual(
      await page.locator("a[download]").evaluateAll((links) => links.map((a) => a.getAttribute("href"))),
      pair.map((a) => a.source),
    );
    assert.equal(await page.locator(".captures").count(), 0);
    console.log("PASS clay · shared body, rig, motion, tile footprint and editable copies");
  }
  const bodies = assets.default.bodies;
  assert.equal(await page.locator('nav a[href^="bodies.html"]').count(), 1);
  await open("bodies.html");
  if (bodies) {
    const read = (url) => readFileSync(resolve(root, url.split("?")[0]));
    assert.equal(bodies.length, 3);
    assert.equal(bodies[0].album, "passengers.swing");
    assert.equal(bodies[2].hash, assets.default.baseline.hash);
    assert.equal(assets.default.baseline.album, "passengers.rings");
    assert.equal(assets.kitten.baseline.album, "passengers.rings");
    assert.match(await page.locator('.bodies-model[data-body-id="C"] p').first().innerText(), /游戏内默认款/);
    assert.equal(new Set(bodies.map((a) => a.hash)).size, 3);
    const models = await Promise.all(
      bodies.map((a) => new GLTFLoader().parseAsync(Uint8Array.from(read(a.model)).buffer, "")),
    );
    const meshes = models.map((m) => m.scene.getObjectByName("Body"));
    const profiles = meshes.map((m) => armProfile(m.geometry));
    for (const candidate of profiles.slice(1))
      assert.ok(
        candidate.every((v, i) => Math.abs(v) < Math.abs(profiles[0][i])),
        "arm profile: " + candidate,
      );
    console.log(
      "Arm profile (%)",
      profiles.map((row) => row.map((v) => (100 * v).toFixed(2))),
    );
    const head = (m) => m.scene.getObjectByName("Head_1").geometry.attributes.position.array;
    for (const [i, model] of models.entries()) {
      const asset = bodies[i];
      assert.ok(read(asset.source).length > 0);
      assert.equal(asset.sprint, 26);
      assert.equal(asset.headWidth, 40);
      assert.deepEqual(head(model), head(models[0]));
      assert.equal(meshes[i].skeleton.bones.length, 16);
      assert.deepEqual(
        meshes[i].skeleton.bones.map((b) => [b.name, b.parent.name]),
        meshes[0].skeleton.bones.map((b) => [b.name, b.parent.name]),
      );
      assert.deepEqual(meshes[i].skeleton.boneInverses, meshes[0].skeleton.boneInverses);
      assert.deepEqual(model.animations[0].tracks, models[0].animations[0].tracks);
      const { data, width, height } = PNG.sync.read(read(asset.drive));
      for (let f = 0; f < 9; f++) {
        const alpha = (x, y) => data[(y * width + 48 * f + x) * 4 + 3];
        const bottom = (x) => {
          for (let y = height - 1; y >= 0; y--) if (alpha(x, y) >= 128) return y;
          return -1;
        };
        for (let x = 0; x < 48; x++) assert.equal(alpha(x, 0) + alpha(x, height - 1), 0);
        for (let y = 0; y < height; y++) assert.equal(alpha(0, y) + alpha(47, y), 0);
        assert.ok(bottom(3) >= 36 && bottom(44) >= 36, asset.label + " hidden hand at " + f);
        if (f === 0) assert.ok(bottom(19) >= 50 && bottom(24) < 50 && bottom(28) >= 50);
        if (f === 1 || f === 5) {
          const stride = bottom(19) - bottom(28);
          assert.ok(Math.abs(stride) >= 7 && stride * (bottom(3) - bottom(44)) < 0);
        }
      }
    }
    assert.deepEqual(
      await page.locator(".bodies-source").evaluateAll((links) => links.map((a) => a.getAttribute("href"))),
      bodies.map((v) => v.source),
    );
    assert.equal(await page.locator(".bodies-delivery img").count(), 9);
    const triplet = page.locator(".bodies-model .stage canvas");
    const frames = () => triplet.evaluateAll((list) => list.map((el) => el.dataset.frame));
    const draw = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const click = async (selector) => {
      await page.locator(selector).click();
      await draw();
    };
    const arm = await pixels();
    await click("[data-body-view=rest]");
    assert.notEqual(await pixels(), arm);
    await click("[data-body-view=arm]");
    assert.equal(await pixels(), arm);
    await click("[data-body-surface=wire]");
    assert.notEqual(await pixels(), arm);
    await click("[data-body-surface=clay]");
    await click("[data-body-view=run]");
    await click("#bodies-prev");
    assert.deepEqual(await frames(), ["8", "8", "8"]);
    const tile = () =>
      page
        .locator(".bodies-tile")
        .first()
        .evaluate((c) => c.toDataURL());
    const before = await tile();
    await click("#bodies-next");
    assert.deepEqual(await frames(), ["1", "1", "1"]);
    assert.notEqual(await tile(), before);
    await click("#bodies-play");
    await page.waitForSelector('.bodies-model .stage canvas:not([data-frame="1"])');
    await click("#bodies-play");
    assert.equal(new Set(await frames()).size, 1);
    await click("[data-body-view=sprint]");
    assert.equal(await page.locator(".bodies-playback").isVisible(), false);
    console.log("PASS bodies · identical head, rig and motion, atlas margins, poses and playback");
  } else {
    assert.equal(await page.locator(".bodies-empty").count(), 1);
  }
  const trio = assets.default.proportions;
  assert.equal(await page.locator('nav a[href^="compare.html"]').count(), 1);
  if (trio) {
    assert.equal(trio.length, 3);
    assert.equal(new Set(trio.map((a) => a.hash)).size, 3);
    // 量投影轮廓，不把单色图中的连通区域直接当成解剖部位。
    const [a, b, c] = trio.map((asset) => {
      assert.equal(asset.headWidth, 40);
      const { data, width } = PNG.sync.read(readFileSync(resolve(root, asset.drive.split("?")[0])));
      const visible = (x, y) => data[(y * width + x) * 4 + 3] >= 128;
      assert.ok(visible(6, 45) && visible(41, 45), asset.label);
      let joined = 0,
        split = 0;
      for (let y = 44; y < 60; y++) {
        if (visible(23, y) && visible(24, y)) joined++;
        else if ([15, 16, 17, 18, 19, 20].some((x) => visible(x, y) && visible(47 - x, y))) split++;
      }
      return { joined, split };
    });
    assert.ok(a.joined < b.joined && b.joined <= c.joined);
    assert.ok(a.split > b.split && b.split >= c.split && c.split > 0);
    console.log("PASS proportions · joined / split", a, b, c);
  }
  await page.getByRole("link", { name: "比例", exact: true }).click();
  await ready();
  assert.equal(await page.locator(".compare-models canvas").count(), 3);
  assert.equal(await page.locator(".compare-proof").count(), 3);

  // 按钮会先更新帧号，模型在下一次绘制才更新。
  const afterDraw = () =>
    page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const select = async (field, value) => {
    const target = page.locator(`button[data-${field}="${value}"]`);
    await target.click();
    await page.waitForSelector(`button[data-${field}="${value}"][aria-pressed=true]`);
    await page.waitForSelector("main[aria-busy=false]");
    await afterDraw();
    assert.deepEqual(errors, []);
  };
  const detail = () =>
    page.locator(".compare-proof figure:first-of-type canvas").evaluateAll((list) => list.map((c) => c.toDataURL()));
  const start = await detail();
  assert.equal(new Set(start).size, 3);
  await select("group", "shape");
  const shapeViews = async () => {
    await afterDraw();
    return page
      .locator(".compare-model canvas, .shape-grid canvas")
      .evaluateAll((list) => list.map((c) => c.toDataURL()));
  };
  const original = await shapeViews();
  assert.equal(new Set(original).size, 4);
  assert.equal(await page.locator(".compare-playback").isVisible(), false);
  for (const [name, value, changed] of [
    ["headHeight", 0.76, [true, true, true, true]],
    ["headDepth", 0.72, [false, true, true, true]],
    ["headForward", -0.017, [false, true, true, true]],
    ["headWidth", 0.9, [true, false, true, true]],
  ]) {
    await page.locator(`[name="${name}"]`).evaluate((slider, value) => {
      slider.value = value;
      slider.dispatchEvent(new Event("input"));
    }, value);
    await expectParam(name, String(value));
    const updated = await shapeViews();
    assert.deepEqual(
      updated.map((img, i) => img !== original[i]),
      changed,
      name,
    );
    await button("原头型").click();
    assert.deepEqual(await shapeViews(), original);
  }
  await button("建议比例").click();
  await page.locator("[name=adjusted]").check();
  await page.locator("[name=oblique]").check();
  await button("复制链接").click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  const chosen = await shapeViews();
  assert.notDeepEqual(chosen, original);
  await page.goto(link);
  await ready();
  assert.deepEqual(await shapeViews(), chosen);
  await select("group", "stance");
  assert.deepEqual(await detail(), start);
  await select("group", "shape");
  assert.deepEqual(await shapeViews(), chosen);
  console.log("PASS head shape controls, three projections, grid and shared link");
  await select("group", "balance");
  const balance = await detail();
  assert.equal(balance[0], start[2]);
  // 对照站姿下沿的投影。脚边只量中央，手臂只量头宽外侧。
  const silhouettes = await page.locator(".compare-proof figure:first-of-type canvas").evaluateAll((list) =>
    list.map((c) => {
      const { width, height } = c;
      const rgba = c.getContext("2d").getImageData(0, 0, width, height).data;
      let foot = -1,
        reach = 0;
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          if (rgba[(y * width + x) * 4] < 130) continue;
          const distance = Math.abs(x - width / 2);
          if (distance < width / 5) foot = y;
          reach = Math.max(reach, distance);
        }
      return { foot, reach };
    }),
  );
  const [base, feet, arms] = silhouettes;
  assert.ok(feet.foot > 0 && feet.foot < base.foot);
  assert.equal(base.reach, feet.reach);
  assert.equal(feet.foot, arms.foot);
  assert.ok(arms.reach > feet.reach);
  await expectParam("compareGroup", "balance");
  console.log("PASS foot and arm projection", silhouettes);
  // 静止姿态的试算不准带入跑步骨骼。
  await button("俯视跑姿").click();
  await expectParam("compareView", "run");
  async function runCycle() {
    const frames = [];
    for (let frame = 1; frame <= 8; frame++) {
      await afterDraw();
      assert.equal(await page.locator(".compare-playback output").textContent(), frame + " / 8");
      const runners = await page.locator(".compare-model canvas").evaluateAll((list) => list.map((c) => c.toDataURL()));
      assert.equal(new Set(runners).size, 1);
      frames.push(runners[0]);
      await button("下一帧").click();
    }
    assert.equal(new Set(frames).size, 8);
    return frames;
  }
  const runs = await runCycle();
  await select("group", "stance");
  assert.deepEqual(await detail(), start);
  assert.deepEqual(await runCycle(), runs);
  await select("group", "depth");
  const depths = await detail();
  assert.equal(depths[0], start[2]);
  assert.equal(new Set(depths).size, 3);
  await select("scale", "native");
  assert.notDeepEqual(await detail(), depths);
  await select("group", "camera");
  await select("depth", "92");
  await select("scale", "game");
  const cameras = await detail();
  assert.equal(new Set(cameras).size, 3);
  assert.equal(cameras[2], depths[1]);
  await expectParam("compareDepth", "92");
  await expectParam("compareScale", "game");
  await page.reload();
  await ready();
  assert.deepEqual(await detail(), cameras);
  await select("group", "stance");
  assert.deepEqual(await detail(), start);
  assert.equal(await page.locator("[data-group=body]").count(), trio ? 1 : 0);
  if (trio) {
    await select("group", "body");
    assert.equal(await page.locator(".compare-scales").isVisible(), false);
    await select("group", "stance");
    assert.deepEqual(await detail(), start);
  }
  await button("侧面").click();
  await expectParam("compareView", "side");
  await page.locator("#compare-head").uncheck();
  await expectParam("compareHead", "0");
  await button("上一帧").click();
  await expectParam("compareFrame", "8");
  await page.reload();
  await ready();
  assert.equal(await page.locator("#compare-head").isChecked(), false);
  assert.equal(await page.locator(".compare-playback output").textContent(), "8 / 8");
  await button("下一帧").click();
  await expectParam("compareFrame", "1");
  await button("播放").click();
  await page.waitForFunction(() => document.querySelector(".compare-playback output").textContent !== "1 / 8");
  await button("暂停").click();
  await expectParam("comparePlay", "0");

  console.log("PASS stance, head depth, cameras and display scales");
  await page.setViewportSize({ width: 390, height: 844 });
  if (bodies) {
    await open("bodies.html?bodyView=run&bodyFrame=4");
    const tiles = await page
      .locator(".bodies-model .stage canvas")
      .evaluateAll((list) => list.map((c) => [c.dataset.frame, c.getBoundingClientRect().top]));
    assert.deepEqual(tiles, Array(3).fill(["4", tiles[0][1]]));
  }
  await open("compare.html?compareGroup=camera&compareDepth=100");
  const tops = await page
    .locator(".compare-model")
    .evaluateAll((cards) => cards.map((card) => card.getBoundingClientRect().top));
  assert.equal(new Set(tops).size, 1);
  await select("group", "shape");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.ok(await page.locator(".shape-grid canvas").evaluate((c) => c.width === c.clientWidth * 2));
  await open("compare.html?compareGroup=shape&headWidth=1.15&headHeight=1.08&headDepth=1&headForward=0.12&oblique=1");
  for (const url of (await shapeViews()).slice(0, 3)) {
    const { data, width, height } = PNG.sync.read(Buffer.from(url.split(",")[1], "base64"));
    const alpha = (x, y) => data[(y * width + x) * 4 + 3];
    assert.ok(alpha(Math.floor(width / 2), Math.floor(height / 2)) > 0);
    for (let x = 0; x < width; x++) assert.equal(alpha(x, 0) + alpha(x, height - 1), 0);
    for (let y = 0; y < height; y++) assert.equal(alpha(0, y) + alpha(width - 1, y), 0);
  }
  await select("group", "balance");
  await button("侧面").click();
  await afterDraw();
  await button("俯视跑姿").click();
  await runCycle();
  for (const name of ["model", "motion", "material", "camera", "level", "delivery"]) {
    await open(name + ".html" + (assets.default.candidate ? "?version=both" : ""));
    if (assets.default.variant) await open(name + ".html?version=pair");
  }
  await open("level.html?finish=1&skin=kitten&art=4");
  console.log("PASS mobile layout · 390×844");
} finally {
  await browser.close();
}
