// 只处理已审核的本机成图。把交付参数登记到烘焙记录，选件与发布由册管理。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { GAME_ID } from "../src/shared/game.ts";
import { hash } from "./local-blender.mjs";

const game = GAME_ID;
const base = new URL(process.env.ERP4_API_URL ?? "http://127.0.0.1:5401");
if (!["127.0.0.1", "localhost", "[::1]"].includes(base.hostname)) throw Error("Local ERP4 only");

export async function api(path, body, headers = {}, method = body === undefined ? "GET" : "POST") {
  const form = body instanceof FormData;
  const response = await fetch(new URL(`/api/games/${game}${path}`, base), {
    method,
    signal: AbortSignal.timeout(60000),
    redirect: "error",
    headers: {
      "X-Request-Id": crypto.randomUUID(),
      "X-Client": "CLI",
      ...(body && !form ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: form ? body : JSON.stringify(body),
  });
  if (!response.ok) throw Error(`${path} HTTP ${response.status} ${await response.text()}`);
  return response;
}
function upload(path, metadata, bytes, file, mime) {
  const form = new FormData();
  form.set("metadata", JSON.stringify(metadata));
  form.set("content", new Blob([bytes], { type: mime }), file);
  return api(path, form).then((response) => response.json());
}
export async function registerImage(
  root,
  {
    product,
    slot,
    name,
    receipt,
    originalId,
    produced,
    prefix,
    file: pngName,
    operation,
    label,
    license,
    attributes,
    details,
  },
) {
  const item = (product_id, attributes, bytes, file, mime) =>
    upload(
      "/items:import",
      { product_id, attributes, sources: [], import_key: `${prefix}-${hash(bytes)}` },
      bytes,
      file,
      mime,
    );
  const png = produced?.png ?? readFileSync(join(root, "art", pngName));
  const { model, image, bake } = produced ?? (await register());
  async function register() {
    // 沿用已登记原件前，在写入模型之前核对内容和所属主题。
    let original;
    if (originalId) {
      assert.match(originalId, /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
      original = await (await api(`/items/${originalId}`)).json();
      assert.equal(original.id, originalId);
      assert.equal(original.product_id, product);
      assert.equal(original.deleted_at, null);
      assert.equal(original.attributes.theme, name);
      assert.equal(original.attributes.target_slot, slot);
      assert.equal(original.content.sha256, receipt.files[pngName]);
    }
    const model = await item(
      "model_asset",
      {
        name: label,
        origin: `${receipt.builder_id}@${receipt.version} sha256:${receipt.source_sha256}`,
        license,
      },
      readFileSync(join(root, "model.glb")),
      "model.glb",
      "model/gltf-binary",
    );

    const image = original ?? (await item(product, attributes, png, pngName, "image/png"));
    const bake = await upload(
      `/items/${model.id}/renders`,
      { name: label, operation, receipt, original_item_id: image.id, delivery: details },
      png,
      pngName,
      "image/png",
    );
    return { model, image, bake };
  }
  assert.equal(bake.recipe.purpose, "BAKE");
  assert.equal(bake.recipe.operation, operation);
  assert.equal(bake.model_id, model.id);
  assert.equal(bake.recipe.original_item_id, image.id);
  assert.equal(bake.content.sha256, hash(png));
  assert.equal(bake.recipe.source_sha256, receipt.source_sha256);
  // 重复生产即使像素一致，也不能把新件塞进旧修订。
  assert.deepEqual(bake.recipe.delivery, details);
  const result = { model: model.id, image: image.id, bake: bake.id, product, slot };
  console.log(JSON.stringify(result, null, 2));
  return result;
}
