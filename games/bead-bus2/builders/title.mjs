// 文本只进入本机建模参数。游戏使用透明烘焙图，不依赖字体和建模工具。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { modelAsset } from "@erp4/sdk";
import { decodePng } from "@erp4/sdk/png";
import { environment, hash, run } from "./local-blender.mjs";

const font = "var/titles/font/ZCOOLKuaiLe-Regular.ttf";
const json = (file) => JSON.parse(readFileSync(file));
const save = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { flag: "wx" });

export function readTitle(value) {
  if (typeof value !== "string" || !/^\p{Script=Han}{2,10}$/u.test(value))
    throw Error("Expected 2–10 Chinese characters");
  return value;
}

export function checkTitle(bytes, size) {
  const { width, height, data } = decodePng(bytes, { max_dimension: 2048 });
  assert.deepEqual([width, height], size);
  assert.equal(bytes[25], 6, "Expected RGBA PNG");
  let left = width,
    top = height,
    right = 0,
    bottom = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (!data[4 * (x + y * width) + 3]) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x + 1);
      bottom = Math.max(bottom, y + 1);
    }
  assert.ok(right > left && bottom > top, "Empty title");
  assert.ok(left > 0 && top > 0 && right < width && bottom < height, "Clipped title");
  return { bounds: [left, top, right, bottom], rgba: hash(data) };
}

export function titleOptions(args) {
  const [title, dest, ...options] = args;
  if (!dest || options.length % 2) throw Error("Expected <title> <new-folder> [--style profile] [--size WxH]");
  const spec = json(new URL("./title-v1/builder.json", import.meta.url));
  let style = "marshmallow",
    size = spec.outputs.TITLE.size;
  const seen = new Set();
  for (let i = 0; i < options.length; i += 2) {
    const key = options[i],
      value = options[i + 1];
    assert.ok(!seen.has(key), "Duplicate option");
    seen.add(key);
    if (key === "--style") style = value;
    else if (key === "--size") {
      assert.match(value, /^[1-9]\d{1,3}x[1-9]\d{1,3}$/);
      size = value.split("x").map(Number);
    } else throw Error("Unknown title option");
  }
  assert.ok(
    size.every((n) => n >= 64 && n <= 2048),
    "Title dimensions must be 64–2048",
  );
  assert.ok(spec.params.style.includes(style), "Unknown title profile");
  return { text: readTitle(title), dest, style, size };
}

function build({ text, dest, style, size }) {
  const bytes = readFileSync(font);
  const fontHash = hash(bytes);
  assert.equal(
    fontHash,
    "812a6fc1fe54b6d73a419245c32dfeba8aa33104d5be90d1cf6af082007cb71d",
    "Unexpected ZCOOL KuaiLe font",
  );
  const snapshot = JSON.parse(
    execFileSync(process.execPath, ["tooling/blender/seal.mjs", "games/bead-bus2/builders/title-v1", "--snapshot"]),
  );
  const source = realpathSync(join(snapshot.dir, "package"));
  const spec = json(join(source, "builder.json"));
  const app = environment();
  mkdirSync(dest);
  const output = realpathSync(dest);
  mkdirSync(join(output, "art"));
  cpSync(source, join(output, "archive/package"), { recursive: true });
  cpSync(join(snapshot.dir, "manifest.json"), join(output, "archive/manifest.json"));
  // 先把文字转成网格。Blender 在离线沙箱里只读取几何数据和已封存的脚本。
  execFileSync(
    "uv",
    ["run", "--no-project", "--script", join(source, "shape.py"), text, style, realpathSync(font), output],
    {
      stdio: "inherit",
      timeout: 120000,
    },
  );
  run(source, output, ["-P", join(source, spec.entry), "--", output, ...size.map(String)]);
  const model = readFileSync(join(output, "model.glb"));
  modelAsset.measure_content(model);
  const image = readFileSync(join(output, "art/title.png"));
  const { bounds, rgba } = checkTitle(image, size);
  const imageId = `sha256:${hash(JSON.stringify(app))}`;
  const { game_id, builder_id, version } = spec;
  save(join(output, "art/receipt.json"), {
    game_id,
    builder_id,
    version,
    source_sha256: snapshot.source_sha256,
    image_id: imageId,
    model_sha256: hash(model),
    files: { "title.png": hash(image) },
  });
  save(join(output, "source.json"), {
    text,
    style,
    size,
    bounds,
    rgba,
    app,
    font: fontHash,
    source_sha256: snapshot.source_sha256,
    scene: hash(readFileSync(join(output, "scene.blend"))),
    geometry: hash(readFileSync(join(output, "mesh.json"))),
  });
  console.info("TITLE CHECK", text, bounds, dest);
}

function replay(folder, dest) {
  const root = realpathSync(folder);
  const { text, app, size, rgba, scene } = json(join(root, "source.json"));
  const sceneFile = join(root, "scene.blend");
  assert.deepEqual(app, environment());
  assert.equal(hash(readFileSync(sceneFile)), scene);
  assert.equal(checkTitle(readFileSync(join(root, "art/title.png")), size).rgba, rgba);
  mkdirSync(dest);
  const output = realpathSync(dest);
  run(root, output, [sceneFile, "-o", join(output, "title-####"), "-f", "1"]);
  assert.equal(checkTitle(readFileSync(join(output, "title-0001.png")), size).rgba, rgba, "Scene changed on reload");
  console.info("TITLE REPLAY", text, rgba);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args[0] === "--replay") {
    if (args.length !== 3) throw Error("Expected --replay <folder> <new-folder>");
    replay(args[1], args[2]);
  } else build(titleOptions(args));
}
