// pixel-bus 的交付全链路（假供应商，PostgreSQL + MinIO，worker 在本进程；ADR-0042 §9、ADR-0044 §7，阶段 2c 块 5）：
// 槽位清单经 A20 建册（`validate_only` 的差异与正式应用按槽名一致）→ 假供应商生产皮肤图、界面图，本地合成音效 →
// 自动分配（同名槽优先）→ 发布 → 用平台的 `asset-pack` 导出 → `readAssetPack` 读出清单的每个槽且各有文件
// （零缺口，校验和与大小全对）。不满足条件的件放不进格（A12 报 `CELL_SPEC_MISMATCH`）。
import { pixelBusGame } from "@erp4/game-pixel-bus/module";
import { readAssetPack } from "@erp4/sdk/asset-pack";
import { decodePng, encodePng } from "@erp4/sdk/png";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createFakeProvider } from "../../host/index.ts";
import { type AlbumsHarness, call, HOST, type JobBody, openAlbumsHarness, readZip, settled } from "./albums-harness.ts";

const GAME = "pixel-bus";
let h: AlbumsHarness;

beforeAll(async () => {
  // 默认假图是三条彩色横带。交付样例需要可染色的白色车身，保留透明边缘和随提示词变化的装饰色。
  const fake = createFakeProvider();
  h = await openAlbumsHarness({
    worker: true,
    // 通用生产清单覆盖未登记交付合同的游戏。有合同的完整路径见 pixel-bus-motion。
    games: [{ ...pixelBusGame, asset_contracts: [] }],
    imageProviders: {
      FAKE: {
        async generate(request) {
          const reply = await fake.generate(request);
          if (reply.kind !== "RECEIVED" || !reply.image) return reply;
          const image = decodePng(reply.image);
          const { width, height, data } = image;
          for (let y = Math.floor(height / 4); y < (height * 3) / 4; y++) {
            data.fill(255, (y * width + Math.floor(width / 4)) * 4, (y * width + Math.ceil((width * 3) / 4)) * 4);
          }
          return { ...reply, image: encodePng(image) };
        },
      },
    },
  });
});
afterAll(() => h.close());

const api = (method: "GET" | "POST", path: string, options: { body?: unknown; ifMatch?: string } = {}) =>
  call(h, method, path, { ...options, game: GAME });

/** Submits a Job of the game and waits for it; it must succeed. */
async function run(type: string, params: object): Promise<JobBody> {
  const accepted = await api("POST", "/jobs", { body: { type, params } });
  expect(accepted.status, JSON.stringify(accepted.body)).toBe(202);
  const done = await settled(h, accepted.body.id, GAME);
  expect(done.state, JSON.stringify(done.failure)).toBe("SUCCEEDED");
  return done;
}

async function importReference(bytes: Uint8Array): Promise<string> {
  const boundary = "----delivery";
  const metadata = {
    product_id: "reference_image",
    attributes: { production_usage: "production", name: "参考" },
    sources: [],
    import_key: "ref",
  };
  const payload = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="metadata"\r\n\r\n${JSON.stringify(metadata)}\r\n`,
    ),
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="content"; filename="r.png"\r\nContent-Type: image/png\r\n\r\n`,
    ),
    Buffer.from(bytes),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const response = await h.app.inject({
    method: "POST",
    url: `/api/games/${GAME}/items:import`,
    headers: { ...HOST, "x-client": "CLI", "content-type": `multipart/form-data; boundary=${boundary}` },
    payload,
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json().id;
}

async function put(path: string, body: object) {
  const current = await api("GET", path);
  const saved = await h.app.inject({
    method: "PUT",
    url: `/api/games/${GAME}${path}`,
    headers: { ...HOST, "x-client": "CLI", "if-match": current.etag as string },
    payload: body as Record<string, unknown>,
  });
  expect(saved.statusCode, saved.body).toBe(200);
}

const skinSpec = (frame: number) => ({ frame_width: frame, frame_height: frame, frames: 1, alpha: true });
const slotOf = (name: string, spec: object, product_id = "skin_image") => ({ name, product_id, title: name, spec });
const manifest = (pack: string, slots: object[]) => ({
  format: "erp4.slot-manifest/1",
  game_id: GAME,
  pack,
  slots,
});
const apply = (exporter: string, body: object, validateOnly = false, baseDigest?: string) =>
  api("POST", `/albums:apply-manifest${validateOnly ? "?validate_only=true" : ""}`, {
    body: { exporter, manifest: body, ...(baseDigest === undefined ? {} : { base_digest: baseDigest }) },
  });
const names = (list: { name: string }[]) => list.map((entry) => entry.name).sort();

async function allocateAndPublish(albumId: string) {
  const head = await api("GET", `/albums/${albumId}`);
  const submitted = await api("POST", `/albums/${albumId}:allocate`, {
    body: { mode: "EMPTY_ONLY" },
    ifMatch: head.etag as string,
  });
  expect(submitted.status, JSON.stringify(submitted.body)).toBe(202);
  const job = await settled(h, submitted.body.id, GAME);
  expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
  const applied = await api("POST", `/albums/${albumId}:apply-plan`, {
    body: { job_id: job.id },
    ifMatch: (await api("GET", `/albums/${albumId}`)).etag as string,
  });
  expect(applied.status, JSON.stringify(applied.body)).toBe(200);
  const published = await api("POST", `/albums/${albumId}:publish`, {
    ifMatch: (await api("GET", `/albums/${albumId}`)).etag as string,
  });
  expect(published.status, JSON.stringify(published.body)).toBe(200);
}

async function exportPack(albumId: string, body: object = {}) {
  const submitted = await api("POST", `/albums/${albumId}:export`, { body });
  expect(submitted.status, JSON.stringify(submitted.body)).toBe(202);
  const job = await settled(h, submitted.body.id, GAME);
  expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
  const file = job.result.files[0];
  const response = await h.app.inject({
    method: "GET",
    url: `/api/games/${GAME}/jobs/${job.id}/files/${encodeURIComponent(file.name)}`,
    headers: HOST,
  });
  expect(response.statusCode).toBe(200);
  const entries = readZip(new Uint8Array(response.rawPayload));
  // readAssetPack checks every file's presence, size and sha256 and every cross-entry rule; a gap or a mismatch throws.
  const pack = readAssetPack(entries, { allowProjection: "image_export" in body });
  expect(pack.rejected).toEqual([]);
  return { entries, pack };
}

test("fake chain: A20 → produce → allocate (same name first) → publish → export; zero gaps, mismatching items kept out", async () => {
  await put("/image-settings", { provider: "FAKE", default_model: "fake-flat" });
  const reference = await importReference(
    encodePng({ width: 4, height: 4, data: new Uint8Array(48).fill(180), channels: 3 }),
  );
  const finalized = await run("pixel_bus.style_finalize", {
    name: "玩具",
    label: "v1",
    references: [reference],
    prompt_prefix: "flat toy style",
  });
  const style = finalized.result.items[0].item_id as string;

  // ── A20: the skin pack. `validate_only` and the real run give the same diff, compared by slot name.
  const first = await apply("asset-pack", manifest("toy.art", [slotOf("toy.body", skinSpec(64))]));
  expect(first.status, JSON.stringify(first.body)).toBe(201);
  const albumId = first.body.album.id as string;
  const second = manifest("toy.art", [slotOf("toy.body", skinSpec(64)), slotOf("toy.wheel", skinSpec(64))]);
  const checked = await apply("asset-pack", second, true);
  expect(checked.status, JSON.stringify(checked.body)).toBe(200);
  const real = await apply("asset-pack", second, false, first.body.digest);
  expect(real.status, JSON.stringify(real.body)).toBe(200);
  expect(names(checked.body.diff.added)).toEqual(["toy.wheel"]);
  expect(names(checked.body.diff.added)).toEqual(names(real.body.diff.added));
  expect(checked.body.digest).toBe(real.body.digest);

  // 通用清单的单帧用途使用独立名称，避免套用游戏已登记的九帧车身规格。
  // ── Produce with the fake provider: the wheel's item first, then the body's, so recommended order alone would
  // hand the slots the wrong way round; a 32 px item for toy.body fails the conditions (frame width 64).
  const produce = async (target_slot: string, frame: number) =>
    (
      await run("pixel_bus.skin_image_generate", {
        target_slot,
        prompt: target_slot,
        style,
        frames: 1,
        frame_width: frame,
        frame_height: frame,
      })
    ).result.items[0].item_id as string;
  const wheel = await produce("toy.wheel", 64);
  const body = await produce("toy.body", 64);
  const small = await produce("toy.body", 32);

  // An item failing the conditions cannot be placed.
  const cells = (await api("GET", `/albums/${albumId}/cells`)).body.cells as { id: string; slot_id: string }[];
  const bodyCell = cells[0] as { id: string };
  const refused = await api("POST", `/albums/${albumId}:set-cells`, {
    body: { changes: [{ cell_id: bodyCell.id, expected_item_id: null, item_id: small }] },
    ifMatch: (await api("GET", `/albums/${albumId}`)).etag as string,
  });
  expect(refused.status, JSON.stringify(refused.body)).toBe(409);
  expect(refused.body.conflicts).toMatchObject([{ cell_id: bodyCell.id, reason_code: "CELL_SPEC_MISMATCH" }]);

  // Allocation fills each slot with the item of its own name; the 32 px one is nobody's.
  await allocateAndPublish(albumId);
  const placed = (await api("GET", `/albums/${albumId}/cells`)).body.cells as { id: string; item: { id: string } }[];
  expect(placed.map((c) => c.item.id)).toEqual([body, wheel]);

  const skin = await exportPack(albumId);
  expect(skin.pack).toMatchObject({ delivery: true, projection: false, game_id: GAME, pack: "toy.art" });
  expect(skin.pack.manifest_digest).toBe(real.body.digest);
  expect(
    skin.pack.entries.map((e) => [e.key, e.kind, (e as { grid?: { frames: number } }).grid?.frames]).sort(),
  ).toEqual([
    ["toy.body", "image", 1],
    ["toy.wheel", "image", 1],
  ]);
  expect(Object.keys(skin.entries).sort()).toEqual(["asset-pack.json", "toy.body.png", "toy.wheel.png"]);

  // ── Audio: a pack of one canonical sound effect synthesized locally (free).
  await put("/audio-settings", {
    sfx: { provider: "FAKE", default_model: "fake-audio" },
    music: { provider: "FAKE", default_model: "fake-audio" },
    voice: { provider: null, default_model: null },
  });
  const audioManifest = manifest("toy.sfx", [
    slotOf("sfx.ui", { type: "SFX", loop: false, target_slot: "sfx.ui", channels: 1 }, "audio"),
  ]);
  const audio = await apply("asset-pack", audioManifest);
  expect(audio.status, JSON.stringify(audio.body)).toBe(201);
  // The synthesized click is too quiet for the SFX target (its short transient hits the true-peak limit first), so
  // the fake model's clip, normalized by the conform step to the target loudness, is the sound for the slot.
  await run("pixel_bus.audio_generate", {
    type: "SFX",
    prompt: "a short pop",
    name: "啵",
    description: "一声短促的啵",
    duration_ms: 500,
    target_slot: "sfx.ui",
  });
  await allocateAndPublish(audio.body.album.id);
  const sfx = await exportPack(audio.body.album.id);
  expect(sfx.pack).toMatchObject({ delivery: true, pack: "toy.sfx" });
  expect(sfx.pack.entries.map((e) => [e.key, e.path, e.kind])).toEqual([["sfx.ui", "sfx.ui.wav", "audio"]]);
  expect((sfx.pack.entries[0] as { audio?: { sample_frames: number } }).audio?.sample_frames).toBeGreaterThan(0);
});

test("home illustration keeps its pack, manifest and anchors through an explicit JPEG projection", async () => {
  await put("/image-settings", { provider: "FAKE", default_model: "fake-flat" });
  const generated = await run("pixel_bus.home_image_generate", { theme: "湖泊" });
  const framed = await run("pixel_bus.home_image_focus", {
    derived_from_skin: [generated.result.items[0].item_id],
    left: 134,
    top: 350,
    right: 890,
    bottom: 1374,
  });
  const slot = slotOf("home.illustration", {
    frame_width: 1024,
    frame_height: 2048,
    frames: 1,
    alpha: false,
    anchors: ["focus_min", "focus_max"],
  });
  const home = manifest("home.island.portrait", [{ ...slot, title: "首页插画" }]);
  const album = await apply("asset-pack", home);
  expect(album.status, JSON.stringify(album.body)).toBe(201);
  await allocateAndPublish(album.body.album.id);
  const { pack } = await exportPack(album.body.album.id);
  expect(pack).toMatchObject({
    delivery: true,
    projection: false,
    pack: home.pack,
    manifest_digest: album.body.digest,
  });
  expect(pack.entries).toMatchObject([
    {
      item_id: framed.result.items[0].item_id,
      image: { width: 1024, height: 2048, trimmed: false, alpha: "none" },
      anchors: [
        { name: "focus_min", x: 0.1309, y: 0.1709 },
        { name: "focus_max", x: 0.8691, y: 0.6709 },
      ],
    },
  ]);
  const slotId = album.body.album.slots[0].id;
  const compressed = await exportPack(album.body.album.id, {
    format: "asset-pack",
    image_export: { slot_id: slotId, format: "JPEG", quality: 85 },
  });
  expect(compressed.pack).toMatchObject({
    delivery: false,
    projection: true,
    album: pack.album,
    game_id: GAME,
    pack: home.pack,
    manifest_digest: pack.manifest_digest,
  });
  expect(() => readAssetPack(compressed.entries)).toThrow(expect.objectContaining({ code: "NOT_A_DELIVERY" }));
  expect(compressed.pack.entries).toMatchObject([
    {
      ...pack.entries[0],
      media_type: "image/jpeg",
      path: "home.illustration.jpg",
      sha256: expect.not.stringMatching(pack.entries[0]?.sha256 ?? ""),
      size_bytes: expect.any(Number),
      extensions: { erp4: { image_export: { format: "jpeg", quality: 85, source_sha256: pack.entries[0]?.sha256 } } },
    },
  ]);
  expect(compressed.entries["home.illustration.jpg"]?.subarray(0, 3)).toEqual(Uint8Array.of(255, 216, 255));
  const originalAgain = await exportPack(album.body.album.id);
  expect(originalAgain.pack).toEqual(pack);
}, 30000);
