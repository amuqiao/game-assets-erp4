// 隔离库验证真实导入、回收恢复、单槽发布与交付，不触碰本机素材。
import { createHash } from "node:crypto";
import { pixelBusGame } from "@erp4/game-pixel-bus/module";
import { defineAssetContract } from "@erp4/sdk";
import { afterAll, beforeAll, expect, test } from "vitest";
import { type AlbumsHarness, call, HOST, openAlbumsHarness, readZip, settled } from "./albums-harness.ts";

const game = "pixel-bus";
const spec = {
  template: "cat_pixel",
  version: 1,
  source_sha256: "4401cac7e4abbce494ff95361b73c2ff72a0b686570af7ec4b9a1e18d5c53db1",
  use: "departure",
};
const slots = [{ name: "departure", product_id: "procedural_motion", spec }];
const contract = defineAssetContract({
  game_id: game,
  id: "unit",
  version: 1,
  slots,
  selections: slots.map((s) => ({ position: s.name, product_id: s.product_id, outputs: { main: s.name } })),
});
let h: AlbumsHarness;
beforeAll(async () => {
  h = await openAlbumsHarness({
    games: [{ ...pixelBusGame, asset_contracts: [contract, ...(pixelBusGame.asset_contracts ?? [])] }],
    worker: true,
  });
});
afterAll(async () => {
  await h?.close();
});
const api = (method: "POST" | "GET" | "DELETE", path: string, body?: object, ifMatch?: string) =>
  call(h, method, path, { game, ...(body ? { body } : {}), ...(ifMatch ? { ifMatch } : {}) });

async function putItem(content: string, key: string, source?: string) {
  const metadata = {
    product_id: "procedural_motion",
    attributes: { production_usage: "production", title: "小猫扑像素" },
    import_key: key,
    sources: source ? [{ role: "derived_from_motion", item_id: source, position: null }] : [],
  };
  const payload = Buffer.from(
    [
      "--motion",
      'Content-Disposition: form-data; name="metadata"',
      "",
      JSON.stringify(metadata),
      "--motion",
      'Content-Disposition: form-data; name="content"; filename="motion.json"',
      "Content-Type: application/json",
      "",
      content,
      "--motion--",
      "",
    ].join("\r\n"),
  );
  return h.app.inject({
    method: "POST",
    url: `/api/games/${game}/items:import`,
    headers: { ...HOST, "x-client": "CLI", "content-type": "multipart/form-data; boundary=motion" },
    payload,
  });
}

test("motion: import, restore, publish a single selected config and recover original bytes", async () => {
  const { source_sha256 } = spec;
  const config = { params: { ink: "#ffffff" }, format: "pixel-bus.motion@1", ...spec };
  const raw = `${JSON.stringify(config, null, 2)}\n`;
  const bad = await putItem(raw.replace(source_sha256, "a".repeat(64)), "bad");
  expect(bad.json().code).toBe("ITEM_CONTENT_INVALID");
  const base = await putItem(raw, "base");
  expect(base.statusCode, base.body).toBe(201);
  const id = base.json().id;
  expect((await putItem(raw, "base")).json().id).toBe(id);
  const forgedSource = await putItem(raw.replace("#ffffff", "#faceaa"), "child", id);
  expect(forgedSource.statusCode).toBe(422);
  expect(forgedSource.json().errors[0].code).toBe("NOT_ALLOWED");
  const variant = await api("POST", "/jobs", {
    type: "pixel_bus.motion_generate",
    params: { title: "暖色小猫", ink: "#faceaa", derived_from_motion: id },
  });
  expect(variant.status, JSON.stringify(variant.body)).toBe(202);
  const made = await settled(h, variant.body.id, game);
  expect(made.state, JSON.stringify(made.failure)).toBe("SUCCEEDED");
  expect((await api("DELETE", `/items/${id}`)).body.code).toBe("ITEM_HAS_HOLDERS");
  const child = made.result.items[0].item_id;
  expect((await api("DELETE", `/items/${child}`)).status).toBe(204);
  const restored = await api("POST", "/trash-entries:batch-restore", {
    entries: [{ id: child, kind: "ITEM", deletion_generation: 1 }],
  });
  expect(restored.body.results[0].status).toBe(200);
  expect((await api("GET", `/items/${child}`)).body.attributes.ink).toBe("#faceaa");
  const applied = await api("POST", "/albums:apply-manifest", {
    exporter: "asset-pack",
    manifest: {
      format: "erp4.slot-manifest/1",
      game_id: game,
      pack: "home.motion",
      contract_digest: contract.digest,
      slots,
    },
  });
  expect(applied.status, JSON.stringify(applied.body)).toBe(201);
  const path = `/albums/${applied.body.album.id}`;
  const cells = (await api("GET", `${path}/cells`)).body.cells;
  expect(cells).toHaveLength(1);
  const changes = [{ cell_id: cells[0].id, expected_item_id: null, item_id: id }];
  const placed = await api("POST", `${path}:set-cells`, { changes });
  expect(placed.status, JSON.stringify(placed.body)).toBe(200);
  const published = await api(
    "POST",
    `${path}:publish`,
    undefined,
    JSON.stringify((await api("GET", path + "/cells")).body.review_digest),
  );
  expect(published.status, JSON.stringify(published.body)).toBe(202);
  const publication = await settled(h, published.body.id, game);
  expect(publication.state, JSON.stringify(publication.failure)).toBe("SUCCEEDED");
  const task = await api("POST", `${path}:export`, {});
  expect(task.status, JSON.stringify(task.body)).toBe(202);
  const job = await settled(h, task.body.id, game);
  expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
  const response = await h.app.inject({
    method: "GET",
    url: `/api/games/${game}/jobs/${job.id}/files/${encodeURIComponent(job.result.files[0].name)}`,
    headers: HOST,
  });
  expect(response.statusCode).toBe(200);
  const entries = readZip(response.rawPayload);
  expect(Object.keys(entries).sort()).toEqual(["asset-pack.json", "departure.json"]);
  expect(new TextDecoder().decode(entries["departure.json"])).toBe(raw);
  expect(JSON.parse(new TextDecoder().decode(entries["asset-pack.json"]))).toMatchObject({
    format: "erp4.asset-pack",
    delivery: true,
    projection: false,
    game_id: game,
    asset_contract: { id: "unit", version: 1, digest: contract.digest },
    manifest_digest: applied.body.digest,
    album: { id: applied.body.album.id, revision: publication.result.album_revision },
    entries: [
      {
        product_id: "procedural_motion",
        kind: "json",
        item_id: id,
        sha256: createHash("sha256").update(raw).digest("hex"),
      },
    ],
  });
  const manifest = { format: "erp4.slot-manifest/1", game_id: game, pack: "test.incomplete", slots };
  const before = await api("GET", "/albums");
  for (const suffix of ["?validate_only=true", ""]) {
    const missing = await api("POST", "/albums:apply-manifest" + suffix, { exporter: "asset-pack", manifest });
    expect(missing.status).toBe(422);
    expect(missing.body).toMatchObject({
      code: "VALIDATION_FAILED",
      errors: [{ pointer: "/manifest/contract_digest", code: "REQUIRED" }],
    });
  }
  expect((await api("GET", "/albums")).body.total).toBe(before.body.total);
  const create = (digest: string) =>
    api("POST", "/albums:apply-manifest", {
      exporter: "asset-pack",
      manifest: { ...manifest, contract_digest: digest },
    });
  expect((await create("0".repeat(64))).body.code).toBe("VALIDATION_FAILED");
  const visual = pixelBusGame.asset_contracts?.[0];
  if (!visual) throw Error("Missing game contract");
  const title = visual.definition.slots.find((s) => s.name === "home.title");
  if (!title) throw Error("Missing title slot");
  const idRef = "10000000-0000-4000-8000-000000000001";
  const model_image = {
    model: idRef,
    bake: idRef,
    item: idRef,
    source: "a".repeat(64),
    sha256: "b".repeat(64),
    product: title.product_id,
    slot: title.name,
    details: {},
  };
  const forged = await api("POST", "/albums:apply-manifest", {
    exporter: "asset-pack",
    manifest: {
      ...manifest,
      contract_digest: visual.digest,
      slots: [{ ...title, spec: { ...title.spec, model_image } }],
    },
  });
  expect(forged.body.code).toBe("VALIDATION_FAILED");
  const incomplete = await create(visual.digest);
  expect(incomplete.status).toBe(422);
  const missing = visual.definition.selections.filter((s) => !slots.some((slot) => slot.name === s.position));
  for (const selection of missing)
    expect(incomplete.body.errors).toContainEqual(
      expect.objectContaining({ pointer: "/manifest/slots", message: expect.stringContaining(selection.position) }),
    );
  expect((await api("GET", "/albums")).body.total).toBe(before.body.total);
  // 绕过登记校验构造损坏的草稿，确认发布仍会独立复核每个必需位置。
  const damaged = await create(contract.digest);
  expect(damaged.status).toBe(201);
  await h.sql.query("UPDATE albums.albums SET contract_digest=$2 WHERE id=$1", [damaged.body.album.id, visual.digest]);
  const other = "/albums/" + damaged.body.album.id;
  const target = (await api("GET", other + "/cells")).body.cells[0].id;
  expect((await api("POST", other + ":set-cells", { changes: [{ ...changes[0], cell_id: target }] })).status).toBe(200);
  const denied = await api(
    "POST",
    other + ":publish",
    undefined,
    JSON.stringify((await api("GET", other + "/cells")).body.review_digest),
  );
  expect(denied.status).toBe(409);
  expect(denied.body.code).toBe("ALBUM_DELIVERY_UNMET");
  expect(denied.body.problems).toHaveLength(missing.length);
  for (const selection of missing) {
    expect(denied.body.problems).toContainEqual(
      expect.objectContaining({
        code: "CONTRACT_SELECTION_INVALID",
        message: expect.stringContaining(selection.position),
      }),
    );
  }
  expect((await api("GET", other)).body.state).toBe("DRAFT");
  expect((await api("GET", path)).body.state).toBe("PUBLISHED");
});

test("motion production creates one tuned original, retaining its source and rejecting invalid settings", async () => {
  const type = "pixel_bus.motion_generate";
  const accepted = await api("POST", "/jobs", { type, params: { title: "初始白线" } });
  expect(accepted.status, JSON.stringify(accepted.body)).toBe(202);
  const first = await settled(h, accepted.body.id, game);
  expect(first.state, JSON.stringify(first.failure)).toBe("SUCCEEDED");
  const source = first.result.items[0].item_id;
  const params = {
    title: "小猫暖黄",
    template: "cat_pixel",
    ink: "#FFD36A",
    stroke: 110,
    speed: 85,
    amplitude: 120,
    derived_from_motion: source,
  };
  const bad = await api("POST", "/jobs", { type, params: { ...params, speed: 51 } });
  expect(bad.status).toBe(422);
  const result = await api("POST", "/jobs", { type, params });
  expect(result.status, JSON.stringify(result.body)).toBe(202);
  const made = await settled(h, result.body.id, game);
  expect(made.state, JSON.stringify(made.failure)).toBe("SUCCEEDED");
  expect(made.result.items).toHaveLength(1);
  const id = made.result.items[0].item_id;
  const item = await api("GET", `/items/${id}`);
  expect(item.body).toMatchObject({
    product_id: "procedural_motion",
    title: params.title,
    attributes: { version: 2, ink: params.ink, template: params.template },
  });
  const original = await h.app.inject({ method: "GET", url: `/api/games/${game}/items/${id}/content`, headers: HOST });
  expect(original.statusCode).toBe(200);
  expect(original.json()).toMatchObject({
    version: 2,
    params: { ink: params.ink, speed: 85, stroke: 110, amplitude: 120 },
  });
  expect((await api("DELETE", `/items/${source}`)).body.code).toBe("ITEM_HAS_HOLDERS");
});

test("native contract albums lock required roles, allow extras and copy independently", async () => {
  const mixed = await api("POST", "/albums", {
    name: "错误类型",
    exporter: "pixel-bus.client",
    slots: [{ name: "x", requirements: [{ product_id: "skin_image", count: 1 }] }],
  });
  expect(mixed.status).toBe(422);
  const formats = (await api("GET", "/exporters")).body.items;
  expect(formats.find((e: { format: string }) => e.format === "asset-pack").contracts).toContainEqual(
    expect.objectContaining({ id: "unit", digest: contract.digest }),
  );
  const created = await api("POST", "/albums", {
    name: "季节素材",
    exporter: "asset-pack",
    contract_digest: contract.digest,
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const a = created.body;
  expect(a.name).toBe("季节素材");
  expect(a.slots).toHaveLength(1);
  const path = "/albums/" + a.id;
  const update = async (slots: object[]) => api("POST", path + ":set-slots", { slots }, (await api("GET", path)).etag);
  const required = {
    id: a.slots[0].id,
    name: "departure",
    requirements: [{ product_id: "procedural_motion", count: 1 }],
  };
  const extra = { name: "reserve", requirements: [{ product_id: "ui_image", count: 1 }] };
  expect((await update([extra])).status).toBe(409);
  expect((await update([required, { ...extra, requirements: [{ product_id: "level", count: 1 }] }])).status).toBe(422);
  const added = await update([required, extra]);
  expect(added.status, JSON.stringify(added.body)).toBe(200);
  const b = (await api("POST", path + ":copy", { name: "新组合" })).body;
  expect(b.manifest.contract_digest).toBe(contract.digest);
  expect(b.manifest.pack).not.toBe(a.manifest.pack);
  expect(b.slots).toHaveLength(2);
  expect((await update([required])).status).toBe(200);
  expect((await api("GET", "/albums/" + b.id)).body.slots).toHaveLength(2);
});
