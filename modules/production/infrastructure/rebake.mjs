// 从既有 HTTP 合同只读取证；显式指定受信环境后才在本机新目录复产。
import { execFileSync } from "node:child_process";
import { lstatSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { produceArtwork, readArtworkPackage } from "./artwork.mjs";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const sha = /^[a-f0-9]{64}$/;
const usage =
  "node modules/production/infrastructure/rebake.mjs <game_id> <model_id> <render_id> [<trusted-image-id> <sealed-directory> <new-output-dir>]";
function api(args) {
  return execFileSync("pnpm", ["--silent", "erp4", "api", ...args], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024,
    timeout: 60_000,
    stdio: ["ignore", "pipe", "inherit"],
  });
}

export async function rebake(args, { call = api, bake = produceArtwork, log = console.log } = {}) {
  if (![3, 6].includes(args.length)) throw new Error(`Usage: ${usage}`);
  const [game, modelId, renderId, image, archive, output] = args;
  if (!/^[a-z0-9-]+$/.test(game) || !uuid.test(modelId) || !uuid.test(renderId))
    throw new Error("Invalid game, model or render ID");
  if (image !== undefined) {
    if (!/^sha256:[a-f0-9]{64}$/.test(image)) throw new Error("Expected complete trusted local image ID");
    // 已有目录、文件和悬空链接都不能作为新输出目录；并发创建由最终 mkdir 拒绝。
    try {
      lstatSync(output);
      throw new Error("Output directory already exists");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  const params = ["--param", `game_id=${game}`, "--param", `item_id=${modelId}`];
  let record;
  for (let page = 1; ; page++) {
    const result = JSON.parse(
      await call(["listModelRenders", ...params, "--param", `page=${page}`, "--param", "page_size=100", "--json"]),
    );
    if (
      !Array.isArray(result.items) ||
      result.page !== page ||
      result.page_size !== 100 ||
      !Number.isSafeInteger(result.total) ||
      result.total < 0
    )
      throw new Error("Invalid model render page");
    record = result.items.find((item) => item.id.toLowerCase() === renderId.toLowerCase());
    if (record) break;
    if (page * result.page_size >= result.total) throw new Error("Model render not found");
    if (result.items.length === 0) throw new Error("Incomplete model render page");
  }
  const recipe = record.recipe;
  if (
    record.model_id.toLowerCase() !== modelId.toLowerCase() ||
    recipe?.purpose !== "BAKE" ||
    !/^[a-z0-9_-]+$/.test(recipe.builder_id) ||
    !Number.isSafeInteger(recipe.version) ||
    recipe.version < 1 ||
    !sha.test(recipe.source_sha256) ||
    !/^[A-Z][A-Z0-9_]{0,49}$/.test(recipe.operation) ||
    recipe.operation === "BUILD" ||
    !Number.isSafeInteger(recipe.pixel_width) ||
    recipe.pixel_width < 1 ||
    !Number.isSafeInteger(recipe.pixel_height) ||
    recipe.pixel_height < 1 ||
    (recipe.original_item_id !== undefined && !uuid.test(recipe.original_item_id)) ||
    !sha.test(record.model_sha256) ||
    !sha.test(record.content?.sha256) ||
    !/^sha256:[a-f0-9]{64}$/.test(record.image_id)
  )
    throw new Error("Expected a valid baked model render record");
  log(
    JSON.stringify(
      {
        game_id: game,
        model_id: modelId,
        render_id: record.id,
        recipe,
        image_id: record.image_id,
        model_sha256: record.model_sha256,
        png_sha256: record.content.sha256,
      },
      null,
      2,
    ),
  );
  if (image === undefined) {
    log(
      "复产前请核对并明确追加 <trusted-image-id> <sealed-directory> <new-output-dir>。仅执行记录中的单一工序，输出写入新目录并生成收据。",
    );
    return;
  }
  if (image !== record.image_id) throw new Error("Trusted image does not match recorded image");
  const { spec, identity } = readArtworkPackage(archive);
  if (
    identity.game_id !== game ||
    identity.builder_id !== recipe.builder_id ||
    identity.version !== recipe.version ||
    identity.source_sha256 !== recipe.source_sha256 ||
    !Object.hasOwn(spec.outputs, recipe.operation) ||
    spec.outputs[recipe.operation].model !== true ||
    spec.outputs[recipe.operation].size[0] !== recipe.pixel_width ||
    spec.outputs[recipe.operation].size[1] !== recipe.pixel_height
  )
    throw new Error("Sealed artwork recipe mismatch");
  const temp = mkdtempSync(join(tmpdir(), "erp4-rebake-"));
  try {
    const modelPath = join(temp, "model.glb");
    await call([
      "getItemContent",
      "--param",
      `game_id=${game}`,
      "--param",
      `item_id=${modelId}`,
      "--out",
      modelPath,
      "--json",
    ]);
    const receipt = await bake({
      image,
      archive,
      modelPath,
      output,
      operation: recipe.operation,
      expected: { ...recipe, game_id: game },
      provenance: { model_sha256: record.model_sha256 },
    });
    const comparison = {
      model_id: modelId,
      render_id: record.id,
      ...(recipe.original_item_id ? { original_item_id: recipe.original_item_id } : {}),
      recipe,
      original_png_sha256: record.content.sha256,
      output_matches_original: receipt.files[`${recipe.operation.toLowerCase()}.png`] === record.content.sha256,
    };
    writeFileSync(join(output, "comparison.json"), `${JSON.stringify(comparison, null, 2)}\n`, { flag: "wx" });
    log(
      `已复产到 ${resolve(output)}；输出摘要${comparison.output_matches_original ? "与原记录一致" : "与原记录不同，请复核"}。收据：${join(resolve(output), "receipt.json")}`,
    );
    return receipt;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  await rebake(process.argv.slice(2));
