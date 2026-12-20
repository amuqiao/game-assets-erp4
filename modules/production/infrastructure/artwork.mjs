// 本地制作专用图层。参数只选择封存合同的既有输出，执行器沿用生产容器的限制。
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { modelAsset } from "@erp4/sdk";
import { decodePng } from "@erp4/sdk/png";
import { runBlender } from "./blender.ts";

const hash = (data) => createHash("sha256").update(data).digest("hex");

// 封存可独立搬走；以内容摘要核验，不依赖归档目录名，不加载其中的宿主脚本。
function regular(path, directory = false) {
  const stat = lstatSync(path);
  if (stat.isSymbolicLink()) throw new Error("Symlink in artwork input");
  if (directory ? !stat.isDirectory() : !stat.isFile()) throw new Error("Unexpected artwork input type");
  return stat;
}

export function readArtworkPackage(archive) {
  regular(archive, true);
  regular(join(archive, "manifest.json"));
  regular(join(archive, "package"), true);
  const release = JSON.parse(readFileSync(join(archive, "manifest.json"), "utf8"));
  if (!/^[a-f0-9]{64}$/.test(release.source_sha256) || !Array.isArray(release.entries))
    throw new Error("Invalid sealed manifest");
  const names = readdirSync(join(archive, "package")).sort();
  if (names.some((name) => !/^[a-z0-9_-]+\.(py|png|json)$/.test(name))) throw new Error("Invalid sealed filename");
  const entries = names.map((name) => {
    const path = join(archive, "package", name);
    const stat = regular(path);
    return [name, stat.size, hash(readFileSync(path))];
  });
  if (
    JSON.stringify(entries) !== JSON.stringify(release.entries) ||
    hash(JSON.stringify(entries)) !== release.source_sha256
  )
    throw new Error("Sealed package content mismatch");
  const spec = JSON.parse(readFileSync(join(archive, "package/builder.json"), "utf8"));
  if (
    spec.entry !== "entry.py" ||
    !Array.isArray(spec.files) ||
    !spec.files.includes("entry.py") ||
    JSON.stringify(["builder.json", ...spec.files].sort()) !== JSON.stringify(names) ||
    !/^[a-z0-9-]+$/.test(spec.game_id) ||
    !/^[a-z0-9_-]+$/.test(spec.builder_id) ||
    !Number.isSafeInteger(spec.version) ||
    spec.version < 1 ||
    !spec.outputs ||
    Array.isArray(spec.outputs) ||
    typeof spec.outputs !== "object"
  )
    throw new Error("Invalid sealed builder");
  for (const [operation, config] of Object.entries(spec.outputs)) {
    if (
      !/^[A-Z][A-Z0-9_]{0,49}$/.test(operation) ||
      operation === "BUILD" ||
      !config ||
      typeof config.model !== "boolean" ||
      !Array.isArray(config.size) ||
      config.size.length !== 2 ||
      config.size.some((value) => !Number.isSafeInteger(value) || value < 1)
    )
      throw new Error("Invalid artwork operation");
  }
  return {
    spec,
    identity: {
      game_id: spec.game_id,
      builder_id: spec.builder_id,
      version: spec.version,
      source_sha256: release.source_sha256,
    },
  };
}

export async function produceArtwork(
  { image, archive, modelPath, output, operation, expected, provenance },
  execute = runBlender,
) {
  if (!/^sha256:[a-f0-9]{64}$/.test(image)) throw new Error("Expected complete trusted local image ID");
  const { spec, identity } = readArtworkPackage(archive);
  if (operation !== undefined && !Object.hasOwn(spec.outputs, operation)) throw new Error("Unknown artwork operation");
  if (
    expected &&
    (Object.entries(identity).some(([key, value]) => expected[key] !== value) ||
      spec.outputs[operation].size[0] !== expected.pixel_width ||
      spec.outputs[operation].size[1] !== expected.pixel_height)
  )
    throw new Error("Sealed artwork recipe mismatch");
  if (regular(modelPath).size > modelAsset.media.max_bytes) throw new Error("Invalid GLB size");
  const model = readFileSync(modelPath);
  modelAsset.measure_content(model);
  if (provenance && hash(model) !== provenance.model_sha256) throw new Error("Original model digest mismatch");
  const files = {};
  const signal = AbortSignal.timeout(300000);
  mkdirSync(output);
  if (provenance) writeFileSync(join(output, "model.glb"), model, { flag: "wx" });
  const outputs = operation === undefined ? Object.entries(spec.outputs) : [[operation, spec.outputs[operation]]];
  for (const [op, config] of outputs) {
    const request = Buffer.from(JSON.stringify({ ...identity, operation: op, params: {} }));
    const data = Buffer.from(await execute(image, config.model ? model : new Uint8Array(), request, signal));
    const png = decodePng(data, { max_dimension: Math.max(...config.size) });
    if (
      png.width !== config.size[0] ||
      png.height !== config.size[1] ||
      data[25] !== 6 ||
      !png.data.some((v, i) => i % 4 === 3 && v > 0) ||
      !png.data.some((v, i) => i % 4 === 3 && v === 0)
    )
      throw new Error("Expected visible artwork on transparent background");
    const name = `${op.toLowerCase()}.png`;
    writeFileSync(join(output, name), data, { flag: "wx" });
    files[name] = hash(data);
  }
  const receipt = {
    ...identity,
    image_id: image,
    model_sha256: hash(model),
    files,
  };
  writeFileSync(join(output, "receipt.json"), `${JSON.stringify(receipt, null, 2)}\n`, { flag: "wx" });
  return receipt;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [image, archive, modelPath, output, operation, ...rest] = process.argv.slice(2);
  if (!output || rest.length)
    throw new Error("Expected <image-id> <archive-dir> <model.glb> <new-output-directory> [operation]");
  await produceArtwork({ image, archive, modelPath, output, operation });
}
