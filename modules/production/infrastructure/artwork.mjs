// 本地制作专用图层。参数只选择封存合同的既有输出，执行器沿用生产容器的限制。
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { modelAsset } from "@erp4/sdk";
import { decodePng } from "@erp4/sdk/png";
import { runBlender } from "./blender.ts";

const [image, archive, modelPath, output, ...rest] = process.argv.slice(2);
if (!output || rest.length) throw new Error("Expected <image-id> <archive-dir> <model.glb> <new-output-directory>");
const release = JSON.parse(readFileSync(join(archive, "manifest.json")));
const spec = JSON.parse(readFileSync(join(archive, "package/builder.json")));
if (!statSync(modelPath).isFile() || statSync(modelPath).size > modelAsset.media.max_bytes)
  throw new Error("Invalid GLB size");
const model = readFileSync(modelPath);
modelAsset.measure_content(model);
const hash = (data) => createHash("sha256").update(data).digest("hex");
const identity = {
  game_id: spec.game_id,
  builder_id: spec.builder_id,
  version: spec.version,
  source_sha256: release.source_sha256,
};
const files = {};
const signal = AbortSignal.timeout(300000);
mkdirSync(output);
for (const [operation, config] of Object.entries(spec.outputs)) {
  if (!/^[A-Z][A-Z0-9_]{0,49}$/.test(operation) || operation === "BUILD") throw new Error("Invalid artwork operation");
  const request = Buffer.from(JSON.stringify({ ...identity, operation, params: {} }));
  const data = Buffer.from(await runBlender(image, config.model ? model : new Uint8Array(), request, signal));
  const png = decodePng(data, { max_dimension: Math.max(...config.size) });
  if (
    png.width !== config.size[0] ||
    png.height !== config.size[1] ||
    data[25] !== 6 ||
    !png.data.some((v, i) => i % 4 === 3 && v > 0) ||
    !png.data.some((v, i) => i % 4 === 3 && v === 0)
  )
    throw new Error("Expected visible artwork on transparent background");
  const name = `${operation.toLowerCase()}.png`;
  writeFileSync(join(output, name), data, { flag: "wx" });
  files[name] = hash(data);
}
writeFileSync(
  join(output, "receipt.json"),
  `${JSON.stringify({ ...identity, image_id: image, model_sha256: hash(model), files }, null, 2)}\n`,
  { flag: "wx" },
);
