// 隔离库验证真实导入、回收恢复、单槽发布与交付，不触碰本机素材。
import { createHash } from "node:crypto";
import { beadBus2Game } from "@erp4/game-bead-bus2/module";
import { afterAll, beforeAll, expect, test } from "vitest";
import { type AlbumsHarness, call, HOST, openAlbumsHarness, readZip, settled } from "./albums-harness.ts";

const game = "bead-bus2";
let h: AlbumsHarness;
beforeAll(async () => {
  h = await openAlbumsHarness({ games: [beadBus2Game], worker: true });
});
afterAll(async () => {
  await h?.close();
});
const api = (method: "POST" | "GET" | "DELETE", path: string, body?: object, ifMatch?: string) =>
  call(h, method, path, { game, ...(body ? { body } : {}), ...(ifMatch ? { ifMatch } : {}) });

async function putItem(content: string, key: string, source?: string) {
  const metadata = {
    product_id: "procedural_motion",
    attributes: { title: "小猫扑像素" },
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
  const source_sha256 = "4401cac7e4abbce494ff95361b73c2ff72a0b686570af7ec4b9a1e18d5c53db1";
  const spec = { template: "cat_pixel", version: 1, source_sha256, use: "departure" };
  const config = { params: { ink: "#ffffff" }, format: "bead-bus2.motion@1", ...spec };
  const raw = `${JSON.stringify(config, null, 2)}\n`;
  const bad = await putItem(raw.replace(source_sha256, "a".repeat(64)), "bad");
  expect(bad.json().code).toBe("ITEM_CONTENT_INVALID");
  const base = await putItem(raw, "base");
  expect(base.statusCode, base.body).toBe(201);
  const id = base.json().id;
  expect((await putItem(raw, "base")).json().id).toBe(id);
  const variant = await putItem(raw.replace("#ffffff", "#faceaa"), "child", id);
  expect(variant.statusCode, variant.body).toBe(201);
  expect((await api("DELETE", `/items/${id}`)).body.code).toBe("ITEM_HAS_HOLDERS");
  const child = variant.json().id;
  expect((await api("DELETE", `/items/${child}`)).status).toBe(204);
  const restored = await api("POST", "/trash-entries:batch-restore", {
    entries: [{ id: child, kind: "ITEM", deletion_generation: 1 }],
  });
  expect(restored.body.results[0].status).toBe(200);
  expect((await api("GET", `/items/${child}`)).body.attributes.ink).toBe("#faceaa");
  const applied = await api("POST", "/albums:apply-manifest", {
    exporter: "bead-bus2.motion",
    manifest: {
      format: "erp4.slot-manifest/1",
      game_id: game,
      pack: "home.motion",
      slots: [{ name: "departure", product_id: "procedural_motion", spec }],
    },
  });
  expect(applied.status, JSON.stringify(applied.body)).toBe(201);
  const path = `/albums/${applied.body.album.id}`;
  const cells = (await api("GET", `${path}/cells`)).body.cells;
  expect(cells).toHaveLength(1);
  const changes = [{ cell_id: cells[0].id, expected_item_id: null, item_id: id }];
  const placed = await api("POST", `${path}:set-cells`, { changes });
  expect(placed.status, JSON.stringify(placed.body)).toBe(200);
  const published = await api("POST", `${path}:publish`, undefined, (await api("GET", path)).etag);
  expect(published.status, JSON.stringify(published.body)).toBe(200);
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
  expect(Object.keys(entries)).toEqual(["departure.json"]);
  const delivery = JSON.parse(new TextDecoder().decode(entries["departure.json"]));
  expect(delivery).toMatchObject({
    format: "bead-bus2.motion-pack@1",
    game_id: game,
    manifest_sha256: applied.body.digest,
    album_id: applied.body.album.id,
    revision: published.body.revision,
    item_id: id,
    original: raw,
    original_sha256: createHash("sha256").update(raw).digest("hex"),
  });
});

test("motion production creates one tuned original, retaining its source and rejecting invalid settings", async () => {
  const type = "bead_bus2.motion_generate";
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
