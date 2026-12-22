// 开口画框的制作和复核。制作机生成原生场景与受限 GLB，服务只登记离线结果。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { modelAsset } from "@erp4/sdk";
import { decodePng } from "@erp4/sdk/png";

const json = (path) => JSON.parse(readFileSync(path));
export const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function checkBorder(bytes, guide) {
  const { width, height, data } = decodePng(bytes, { max_dimension: 2048 });
  const { density: d, railInk, turn, capDepth, opening, clear, crown } = guide;
  assert.equal(width, guide.width * d);
  assert.equal(height, guide.height * d);
  assert.equal(bytes[25], 6, "Expected RGBA PNG");
  const last = [railInk, railInk],
    steps = [0, 0];
  for (let y = 0; y < height; y++) {
    const alpha = (x) => data[(y * width + x) * 4 + 3];
    const counts = [0, 0];
    for (let x = 0; x < width; x++) {
      const edge = Math.min(x, width - x - 1),
        a = alpha(x);
      if ((y < opening * d || (edge < railInk && y < turn * d)) && a < 128)
        throw Error(`Gap in header or rail at ${x},${y}`);
      if (
        (y >= clear * d && edge >= guide.side * d && a) ||
        (y >= crown * d && ((edge >= railInk && a >= 128) || (edge >= guide.side * d - 1 && a))) ||
        (y >= (turn + capDepth) * d && a)
      )
        throw Error(`Unexpected ink at ${x},${y}`);
      if (a >= 128) counts[Number(x >= width / 2)]++;
    }
    if (y < turn * d) continue;
    for (const i of [0, 1]) {
      assert.ok(counts[i] <= last[i], `Foot widens at ${y}`);
      if (counts[i] && counts[i] < last[i]) steps[i]++;
      last[i] = counts[i];
    }
  }
  assert.ok(
    steps.every((n) => n >= d),
    "Missing rounded feet",
  );
}

export function review(root) {
  const { snapshot, image, params, app, scene, render, rgba } = json(join(root, "source.json"));
  const receipt = json(join(root, "art/receipt.json"));
  const source = join(root, "archive", "package");
  const release = json(join(root, "archive", "manifest.json"));
  const entries = release.entries.map(([file]) => {
    assert.match(file, /^[a-z0-9_-]+\.(py|json|png)$/);
    const bytes = readFileSync(join(source, file));
    return [file, bytes.length, hash(bytes)];
  });
  assert.equal(hash(JSON.stringify(entries)), receipt.source_sha256);
  assert.equal(snapshot.source_sha256, receipt.source_sha256);
  assert.equal(release.source_sha256, snapshot.source_sha256);
  assert.equal(release.origin, snapshot.origin);
  assert.deepEqual(release.entries, entries);
  assert.deepEqual(
    readdirSync(source).sort(),
    entries.map(([name]) => name),
  );
  assert.equal(receipt.image_id, image);
  assert.equal(receipt.game_id, "bead-bus2");
  assert.equal(receipt.builder_id, "open_frame_macos");
  const guide = json(join(source, "frame.json"));
  const spec = json(join(source, "builder.json"));
  assert.equal(spec.game_id, receipt.game_id);
  assert.equal(spec.version, receipt.version);
  assert.equal(spec.builder_id, receipt.builder_id);
  assert.deepEqual(
    entries.map(([file]) => file),
    ["builder.json", ...spec.files].sort(),
  );
  assert.deepEqual(spec.outputs.BORDER.size, [guide.width * guide.density, guide.height * guide.density]);
  const { theme } = params;
  assert.ok(Object.hasOwn(guide.themes, theme));
  assert.match(theme, /^[a-z][a-z0-9-]*$/);
  const { pattern, skylineEnd, name } = guide.themes[theme];
  assert.ok(name.trim() && ["paw", "tail"].includes(pattern));
  assert.ok(Number.isInteger(skylineEnd) && skylineEnd > guide.skyStart && skylineEnd <= guide.width / 2);
  const model = readFileSync(join(root, "model.glb")),
    png = readFileSync(join(root, "art/border.png"));
  modelAsset.measure_content(model);
  const gltf = JSON.parse(model.subarray(20, 20 + model.readUInt32LE(12)).toString());
  assert.ok(
    gltf.nodes.some((n) => n.extras?.theme === theme),
    "Model theme mismatch",
  );
  assert.equal(hash(model), receipt.model_sha256);
  assert.equal(hash(png), receipt.files["border.png"]);
  assert.equal(image, `sha256:${hash(JSON.stringify(app))}`);
  assert.equal(hash(readFileSync(join(root, "scene.blend"))), scene, "Scene digest mismatch");
  const ref = guide.themes[theme].reference;
  const raw = ref ? readFileSync(join(root, "art/render.png")) : png;
  assert.equal(hash(raw), render, "Raw render digest mismatch");
  assert.equal(matchReference(raw, ref, ref ? png : undefined), rgba);
  checkBorder(png, guide);
  return { theme, guide, receipt };
}

// 本机美术工具。只运行当前审阅过的制作包快照，不执行外来模型、下载附件或指定路径的脚本。
const blender = "/Applications/Blender.app/Contents/MacOS/Blender";
const profile = `(version 1)
(allow default)
(deny network*)
(deny file-write* (require-not (subpath (param "OUTPUT"))))
(deny file-read* (subpath (param "USERHOME")))
(allow file-read* (subpath (param "SOURCE")) (subpath (param "OUTPUT")))`;

function environment() {
  // 记录实际 Mac 应用镜像，包含可执行文件和已签名的资源清单。与服务端 Docker 镜像分开。
  const exe = hash(readFileSync(blender));
  const resources = hash(readFileSync(join(blender, "../../_CodeSignature/CodeResources")));
  return { platform: process.platform, arch: process.arch, exe, resources };
}

const save = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { flag: "wx" });
function run(source, output, args) {
  execFileSync(
    "/usr/bin/sandbox-exec",
    [
      "-D",
      `OUTPUT=${output}`,
      "-D",
      `SOURCE=${source}`,
      "-D",
      `USERHOME=${homedir()}`,
      "-p",
      profile,
      blender,
      "-b",
      "-t",
      "5",
      "-noaudio",
      "--factory-startup",
      "--disable-autoexec",
      "--python-exit-code",
      "1",
      ...args,
    ],
    { env: { HOME: output, TMPDIR: `${output}/`, PATH: "/usr/bin:/bin" }, timeout: 180000, stdio: "inherit" },
  );
}

export function matchReference(rendered, reference, prior) {
  const pixels = (bytes) => decodePng(bytes, { max_dimension: 2048 }).data;
  const rgba = hash(pixels(rendered));
  if (reference) {
    assert.equal(rgba, reference.rgba, "Render differs from approved RGBA");
    assert.ok(prior, "Expected approved original PNG");
    assert.equal(hash(prior), reference.png, "Wrong reference PNG");
    assert.equal(hash(pixels(prior)), rgba, "Reference pixels differ");
  } else assert.equal(prior, undefined, "Unexpected reference");
  return rgba;
}

function build(theme, root, original) {
  const snapshot = JSON.parse(
    execFileSync(process.execPath, ["tooling/blender/seal.mjs", "games/bead-bus2/builders/frame-v2", "--snapshot"]),
  );
  const source = realpathSync(join(snapshot.dir, "package"));
  const guide = json(join(source, "frame.json"));
  const spec = json(join(source, "builder.json"));
  assert.match(theme, /^[a-z][a-z0-9-]*$/);
  assert.ok(spec.params.theme.includes(theme) && Object.hasOwn(guide.themes, theme), "Unknown frame theme");
  const reference = guide.themes[theme].reference;
  assert.equal(Boolean(reference), Boolean(original), "Approved themes require their original PNG as third argument");
  const prior = original ? readFileSync(original) : undefined;
  const app = environment();
  mkdirSync(root);
  const output = realpathSync(root),
    art = join(output, "art");
  mkdirSync(art);
  // 归档与工程一同搬走，复验时不依赖制作机的绝对路径。
  cpSync(join(snapshot.dir, "package"), join(output, "archive/package"), { recursive: true });
  cpSync(join(snapshot.dir, "manifest.json"), join(output, "archive/manifest.json"));
  run(source, output, ["-P", join(source, "entry.py"), "--", theme, output]);
  const rendered = readFileSync(join(art, "border.png"));
  checkBorder(rendered, guide);
  const rgba = matchReference(rendered, reference, prior);
  // 原图与新渲染所有通道一致时，保留已登记 PNG 的元数据和原件编号。原始渲染独立留档。
  if (prior) {
    renameSync(join(art, "border.png"), join(art, "render.png"));
    writeFileSync(join(art, "border.png"), prior, { flag: "wx" });
  }
  const image = `sha256:${hash(JSON.stringify(app))}`;
  const { game_id, builder_id, version } = spec;
  const receipt = {
    game_id,
    builder_id,
    version,
    source_sha256: snapshot.source_sha256,
    image_id: image,
    model_sha256: hash(readFileSync(join(output, "model.glb"))),
    files: { "border.png": hash(prior ?? rendered) },
  };
  save(join(art, "receipt.json"), receipt);
  save(join(output, "source.json"), {
    snapshot: { origin: snapshot.origin, source_sha256: snapshot.source_sha256 },
    image,
    app,
    params: { theme },
    scene: hash(readFileSync(join(output, "scene.blend"))),
    render: hash(rendered),
    rgba,
  });
  review(output);
}

function replay(root, dest) {
  const { guide, theme } = review(root);
  const source = realpathSync(root);
  const { app, rgba } = json(join(source, "source.json"));
  assert.deepEqual(environment(), app, "Different Blender application");
  mkdirSync(dest);
  const output = realpathSync(dest);
  run(source, output, [join(source, "scene.blend"), "-o", join(output, "border-####"), "-f", "1"]);
  const bytes = readFileSync(join(output, "border-0001.png"));
  checkBorder(bytes, guide);
  assert.equal(hash(decodePng(bytes, { max_dimension: 2048 }).data), rgba, "Scene changed on reload");
  console.info("FRAME REPLAY", theme, rgba);
}

if (import.meta.main) {
  const [theme, root, third, ...extra] = process.argv.slice(2);
  if (!root || extra.length)
    throw Error("Expected <theme> <new-folder> [approved.png] or --replay <reviewed-folder> <new-folder>");
  if (theme === "--replay") {
    if (!third) throw Error("Expected replay destination");
    replay(root, third);
  } else {
    build(theme, root, third);
    console.info("FRAME CHECK", theme, root);
  }
}
