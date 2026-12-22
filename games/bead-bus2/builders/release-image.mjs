// 只处理已审核的本机成图。显式发布单款独立素材册，无权修改已有册位或上架游戏。
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { slotManifestDigest } from "@erp4/sdk";
import { hash } from "./local-blender.mjs";

const game = "bead-bus2";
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
export async function releaseImage(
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
    spec,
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
      { name: label, operation, receipt, original_item_id: image.id },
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
  const origin = {
    product,
    slot,
    model: model.id,
    bake: bake.id,
    item: image.id,
    source: receipt.source_sha256,
    sha256: hash(png),
    details,
  };
  const pack = `${prefix}.${hash(`${image.id}.${bake.id}`).slice(0, 24)}`;
  const albumName = `${operation === "TITLE" ? "首页标题" : "画框"} · ${name} · ${pack}`;
  const body = {
    exporter: "asset-pack",
    manifest: {
      format: "erp4.slot-manifest/1",
      game_id: game,
      pack,
      slots: [
        {
          name: slot,
          title: name,
          product_id: product,
          spec: { ...spec, model_image: origin },
        },
      ],
    },
  };
  const digest = slotManifestDigest(body.manifest);
  // 重试只接续本次成图的同名同规格册，已发布时只重新导出。
  const matches = await (await api(`/albums?q=${encodeURIComponent(pack)}`)).json();
  const found = matches.items.filter((row) => row.name === pack || row.name.endsWith(` · ${pack}`));
  assert.ok(found.length <= 1 && matches.items.length === matches.total, "Ambiguous album search");
  let album;
  if (found.length) {
    album = await (await api(`/albums/${found[0].id}`)).json();
    assert.equal(album.manifest?.pack, pack);
    assert.equal(album.manifest.digest, digest);
    assert.equal(album.exporter, "asset-pack");
  } else {
    const check = await (await api("/albums:apply-manifest?validate_only=true", body)).json();
    assert.equal(check.digest, digest);
  }
  console.info(operation, "ASSETS", model.id, bake.id, image.id);
  if (!album) album = (await (await api("/albums:apply-manifest", body)).json()).album;
  const path = `/albums/${album.id}`;
  assert.equal(album.manifest.digest, digest);
  // 册名给人看，manifest.pack 仍是重试和导入时的稳定标识。已发布版本只读。
  if (album.state === "DRAFT" && album.name === pack) {
    const current = await api(path);
    const tag = current.headers.get("etag");
    assert.ok(tag);
    const draft = await current.json();
    assert.equal(draft.name, pack);
    await api(path, { name: albumName }, { "If-Match": tag, "Content-Type": "application/merge-patch+json" }, "PATCH");
  }
  const cells = async () => (await (await api(`${path}/cells`)).json()).cells;
  const rows = await cells();
  assert.equal(rows.length, 1);
  if (rows[0].item === null) {
    assert.equal(album.state, "DRAFT");
    await api(`${path}:set-cells`, { changes: [{ cell_id: rows[0].id, expected_item_id: null, item_id: image.id }] });
  }
  // 先读版本，再核对册位。并发换件由发布的 If-Match 拒绝。
  const current = await api(path);
  const tag = current.headers.get("etag");
  const head = await current.json();
  assert.equal(head.manifest.digest, digest);
  assert.equal((await cells())[0].item?.id, image.id);
  if (head.state !== "PUBLISHED") {
    assert.equal(head.state, "DRAFT");
    assert.ok(tag);
    await api(`${path}:publish`, undefined, { "If-Match": tag }, "POST");
  }
  const published = await (await api(path)).json();
  assert.equal(published.state, "PUBLISHED");
  assert.equal(published.manifest.digest, digest);
  const task = await (
    await api(`${path}:export`, { format: "asset-pack" }, { "Idempotency-Key": crypto.randomUUID() })
  ).json();
  const job = `/jobs/${task.id}`,
    deadline = Date.now() + 180000;
  while (Date.now() < deadline) {
    const status = await (await api(job)).json();
    if (status.state === "QUEUED" || status.state === "RUNNING") {
      await delay(750);
      continue;
    }
    if (status.state !== "SUCCEEDED") throw Error(JSON.stringify(status.failure));
    const result = status.result;
    assert.equal(result.album_revision, published.revision);
    assert.equal(result.files.length, 1);
    const [file] = result.files;
    assert.equal(file.media_type, "application/zip");
    const data = Buffer.from(await (await api(`${job}/files/${encodeURIComponent(file.name)}`)).arrayBuffer());
    assert.equal(data.length, file.size_bytes);
    const info = {
      ...details,
      slot,
      product,
      pack,
      manifest: digest,
      album: album.id,
      revision: published.revision,
      model: model.id,
      bake: bake.id,
      item: image.id,
      source: receipt.source_sha256,
      sha256: hash(png),
      zip: hash(data),
    };
    writeFileSync(join(root, "asset-pack.zip"), data);
    writeFileSync(join(root, "delivery.json"), `${JSON.stringify(info, null, 2)}\n`);
    console.info(operation, "ALBUM", album.id, published.revision);
    return;
  }
  throw Error(`Export timeout: ${task.id}`);
}
