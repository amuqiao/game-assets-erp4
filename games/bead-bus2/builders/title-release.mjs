// 标题为单帧界面原图，禁止九宫格拉伸。画布与可见区域分别交给素材库和客户端。
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { modelAsset } from "@erp4/sdk";
import { TITLE_SOURCE_SHA256 } from "../src/server/title-release.ts";
import { hash } from "./local-blender.mjs";
import { api, releaseImage } from "./release-image.mjs";
import { checkTitle, readTitle } from "./title.mjs";

export function reviewTitle(root) {
  const bytes = (path) => readFileSync(join(root, path));
  const json = (path) => JSON.parse(bytes(path));
  const { text, style, size, bounds, app, source_sha256, rgba, scene, geometry, font } = json("source.json");
  const receipt = json("art/receipt.json");
  const spec = json("archive/package/builder.json");
  const archive = json("archive/manifest.json");
  const entries = ["builder.json", ...spec.files].sort().map((file) => {
    assert.match(file, /^[a-z0-9_-]+\.(py|json)$/);
    const data = bytes(`archive/package/${file}`);
    return [file, data.length, hash(data)];
  });
  assert.deepEqual(archive.entries, entries);
  assert.equal(hash(JSON.stringify(entries)), source_sha256);
  assert.equal(archive.source_sha256, source_sha256);
  assert.equal(receipt.source_sha256, source_sha256);
  assert.equal(spec.game_id, "bead-bus2");
  assert.ok(["home_title", "home_title_macos"].includes(spec.builder_id));
  for (const key of ["game_id", "builder_id", "version"]) assert.equal(spec[key], receipt[key]);
  assert.equal(receipt.image_id, `sha256:${hash(JSON.stringify(app))}`);
  assert.equal(hash(bytes("scene.blend")), scene);
  const mesh = bytes("mesh.json");
  assert.equal(hash(mesh), geometry);
  const model = JSON.parse(mesh);
  assert.equal(model.text, readTitle(text));
  assert.equal(model.style, style);
  assert.ok(spec.params.style.includes(style));
  const glb = bytes("model.glb");
  assert.equal(hash(glb), receipt.model_sha256);
  modelAsset.measure_content(glb);
  const gltf = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)));
  assert.ok(gltf.nodes.length > 0 && gltf.nodes.every((n) => n.extras?.title === text));
  const png = bytes("art/title.png");
  assert.deepEqual(receipt.files, { "title.png": hash(png) });
  assert.deepEqual(checkTitle(png, size), { bounds, rgba });
  return delivery({ text, style, size, bounds, font }, png, receipt, spec.license);
}

async function reviewJob(id) {
  assert.match(id, /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
  const get = async (path) => (await api(path)).json();
  const job = await get(`/jobs/${id}`);
  assert.equal(job.type, "bead_bus2.home_title");
  assert.equal(job.state, "SUCCEEDED");
  const basis = job.basis.model_build;
  assert.equal(basis.source_sha256, TITLE_SOURCE_SHA256);
  const spec = JSON.parse(readFileSync(new URL("./title-v1/builder.json", import.meta.url)));
  const { text, style, width, height } = basis.params;
  const image = await get(`/items/${job.result.items[0].item_id}`);
  assert.equal(image.product_id, "ui_image");
  assert.equal(image.attributes.target_slot, "home.title");
  const source = image.sources.find((s) => s.role === "model" && !s.missing);
  const model = await get(`/items/${source.item.id}`);
  assert.equal(model.product_id, "model_asset");
  for (const item of [image, model]) {
    assert.equal(item.producer_job_id, id);
    assert.equal(item.deleted_at, null);
  }
  const records = await get(`/items/${model.id}/renders`);
  const bake = records.items.find((r) => r.recipe.operation === "TITLE" && r.recipe.original_item_id === image.id);
  assert.ok(bake);
  assert.equal(bake.image_id, basis.image_id);
  assert.equal(bake.model_sha256, model.content.sha256);
  assert.equal(bake.recipe.source_sha256, basis.source_sha256);
  const png = Buffer.from(await (await api(`/items/${image.id}/content`)).arrayBuffer());
  assert.equal(hash(png), image.content.sha256);
  assert.equal(hash(png), bake.content.sha256);
  const size = [width, height];
  const { bounds } = checkTitle(png, size);
  return {
    ...delivery({ text, style, size, bounds, font: spec.font_sha256 }, png, basis, spec.license),
    produced: { model, image, bake, png },
  };
}

function delivery(details, png, receipt, license) {
  const { text, size } = details;
  const [width, height] = size;
  const slot = "home.title";
  return {
    product: "ui_image",
    slot,
    name: text,
    receipt,
    prefix: "title",
    file: "title.png",
    operation: "TITLE",
    label: `${text}标题`,
    license,
    pack: `title.${hash(png).slice(0, 12)}`,
    spec: { width, height, frames: 1, alpha: true, slice: { top: 0, right: 0, bottom: 0, left: 0 } },
    attributes: {
      target_slot: slot,
      frames: 1,
      frame_width: width,
      slice_top: 0,
      slice_right: 0,
      slice_bottom: 0,
      slice_left: 0,
    },
    details,
  };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.length === 4 && args[0] === "--job" && args[3] === "--publish") {
    const output = await reviewJob(args[1]);
    mkdirSync(args[2]);
    await releaseImage(args[2], output);
  } else if (args.length === 2 && args[1] === "--publish") {
    await releaseImage(args[0], reviewTitle(args[0]));
  } else throw Error("Expected <reviewed-folder> --publish or --job <job-id> <new-folder> --publish");
}
