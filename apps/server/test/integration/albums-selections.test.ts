// 一格选成品，经真实册发布与导出展开叶子；换展示图复用动作图，第二游戏可直接选择单图。
import { createHash } from "node:crypto";
import { contractPositions, defineAssetContract, defineGame, defineProduct, defineSlotSpec, z } from "@erp4/sdk";
import { readAssetPack } from "@erp4/sdk/asset-pack";
import { encodePng } from "@erp4/sdk/png";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { type AlbumsHarness, call, HOST, openAlbumsHarness, readZip, settled } from "./albums-harness.ts";

const image = defineProduct({
  id: "picture",
  title: "图片",
  attributes: [
    { name: "name", title: "名称", type: "STRING", source: "GIVEN", required: true, key: true },
    { name: "width", title: "宽", type: "INTEGER", source: "GIVEN", required: true },
  ],
  title_attribute: "name",
  media: { content: ["image/png"] },
  slot_spec: defineSlotSpec({
    schema: z.strictObject({ width: z.int().positive() }),
    conditions: (s) => [{ attribute: "width", op: "EQ", value: s.width }],
  }),
  delivery: (item) => ({
    kind: "image",
    blocks: {
      image: {
        width: Number(item.attributes.width),
        height: 4,
        scale: 1,
        color_space: "srgb",
        alpha: "none",
        trimmed: false,
      },
      grid: {
        frame_width: Number(item.attributes.width),
        frame_height: 4,
        columns: 1,
        rows: 1,
        frames: 1,
        spacing: 0,
        margin: 0,
      },
    },
  }),
});
const combo = defineProduct({
  id: "appearance",
  title: "外观",
  attributes: [{ name: "name", title: "名称", type: "STRING", source: "GIVEN", required: true, key: true }],
  title_attribute: "name",
  media: { content: ["application/json"] },
  sources: ["portrait", "drive"].map((role) => ({
    role,
    title: role,
    product: "picture",
    required: true,
    required_on_restore: true,
  })),
  delivery_roles: ["drive", "portrait"].map((role) => ({ role, source: role })),
  slot_spec: defineSlotSpec({
    schema: z.strictObject({
      outputs: z.strictObject({
        drive: z.strictObject({ width: z.int() }),
        portrait: z.strictObject({ width: z.int() }),
      }),
    }),
    conditions: (s) =>
      Object.entries(s.outputs).map(([role, spec]) => ({ attribute: role + ".width", op: "EQ", value: spec.width })),
  }),
});
const grouped = defineAssetContract({
  game_id: "shelf",
  id: "art",
  version: 2,
  jpeg: { key: "vehicle.portrait", quality: 88 },
  slots: ["vehicle.drive", "vehicle.portrait"].map((name) => ({ name, product_id: "picture", spec: { width: 4 } })),
  selections: [
    {
      position: "vehicle",
      product_id: "appearance",
      outputs: { drive: "vehicle.drive", portrait: "vehicle.portrait" },
    },
  ],
});
const shared = defineAssetContract({
  game_id: "shelf",
  id: "shared",
  version: 2,
  slots: ["left.drive", "right.drive", "shared.portrait"].map((name) => ({
    name,
    product_id: "picture",
    spec: { width: 4 },
  })),
  selections: ["left", "right"].map((position) => ({
    position,
    product_id: "appearance",
    outputs: { drive: `${position}.drive`, portrait: "shared.portrait" },
  })),
});
const single = defineAssetContract({
  game_id: "single-image",
  id: "art",
  version: 2,
  slots: [{ name: "cover", product_id: "picture", spec: { width: 4 } }],
  selections: [{ position: "cover", product_id: "picture", outputs: { main: "cover" } }],
});
let h: AlbumsHarness;
beforeAll(async () => {
  h = await openAlbumsHarness({
    worker: true,
    games: [
      defineGame({
        id: "shelf",
        title: "组合",
        products: [image, combo],
        jobs: [],
        asset_contracts: [grouped, shared],
      }),
      defineGame({
        id: "single-image",
        title: "单图",
        products: [image],
        jobs: [],
        asset_contracts: [single],
      }),
    ],
  });
});
afterAll(() => h.close());

async function imported(
  game: string,
  name: string,
  product_id = "picture",
  sources: { role: string; item_id: string }[] = [],
  width = 4,
) {
  const boundary = "----selection";
  const metadata = {
    product_id,
    attributes: { name, ...(product_id === "picture" ? { width } : {}) },
    sources: sources.map((s) => ({ ...s, position: null })),
    import_key: name,
  };
  const media = product_id === "picture" ? "image/png" : "application/json";
  const bytes =
    product_id === "picture"
      ? encodePng({
          width,
          height: 4,
          data: Uint8Array.from({ length: width * 4 * 4 }, (_, i) => (i % 4 === 3 ? 255 : name.charCodeAt(0))),
        })
      : new TextEncoder().encode(JSON.stringify({ name, roles: sources.map((s) => s.role) }));
  const response = await h.app.inject({
    method: "POST",
    url: `/api/games/${game}/items:import`,
    headers: { ...HOST, "x-client": "CLI", "content-type": `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="metadata"\r\n\r\n${JSON.stringify(metadata)}\r\n`,
      ),
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="content"; filename="source"\r\nContent-Type: ${media}\r\n\r\n`,
      ),
      Buffer.from(bytes),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json().id as string;
}
async function head(game: string, album: string) {
  return call(h, "GET", `/albums/${album}`, { game });
}
async function cells(game: string, album: string) {
  return (await call(h, "GET", `/albums/${album}/cells`, { game })).body.cells;
}
async function reviewTag(game: string, album: string) {
  const view = await call(h, "GET", `/albums/${album}/cells`, { game });
  expect(view.status, JSON.stringify(view.body)).toBe(200);
  return JSON.stringify(view.body.review_digest);
}
async function publish(game: string, album: string) {
  const result = await call(h, "POST", `/albums/${album}:publish`, {
    game,
    ifMatch: await reviewTag(game, album),
  });
  expect(result.status, JSON.stringify(result.body)).toBe(202);
  const job = await settled(h, result.body.id, game);
  expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
  const current = (await head(game, album)).body;
  expect(current.state).toBe("PUBLISHED");
  expect(current.archives).toEqual(job.result.archives);
  expect(current.revision).toBe(job.result.album_revision);
}
async function exported(game: string, album: string) {
  const submitted = await call(h, "POST", `/albums/${album}:export`, { game, body: {} });
  expect(submitted.status, JSON.stringify(submitted.body)).toBe(202);
  const job = await settled(h, submitted.body.id, game);
  expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
  const response = await h.app.inject({
    method: "GET",
    url: `/api/games/${game}/jobs/${job.id}/files/${job.result.files[0].name}`,
    headers: HOST,
  });
  expect(response.statusCode).toBe(200);
  const archive = (await head(game, album)).body.archives[0];
  expect(archive).toEqual({
    format: "asset-pack",
    size: response.rawPayload.length,
    sha256: createHash("sha256").update(response.rawPayload).digest("hex"),
  });
  const files = readZip(new Uint8Array(response.rawPayload));
  const pack = readAssetPack(files);
  expect(pack.rejected).toEqual([]);
  return JSON.parse(new TextDecoder().decode(files["asset-pack.json"]));
}

test("one chosen appearance expands fixed sources; portrait revision preserves drive and the original album", async () => {
  const drive = await imported("shelf", "drive");
  const portrait = await imported("shelf", "portrait");
  const revisedPortrait = await imported("shelf", "revised-portrait");
  const first = await imported("shelf", "C1", "appearance", [
    { role: "drive", item_id: drive },
    { role: "portrait", item_id: portrait },
  ]);
  const second = await imported("shelf", "C2", "appearance", [
    { role: "drive", item_id: drive },
    { role: "portrait", item_id: revisedPortrait },
  ]);
  const created = await call(h, "POST", "/albums", {
    game: "shelf",
    body: { name: "原册", exporter: "asset-pack", contract_digest: grouped.digest },
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  expect(created.body.slots).toHaveLength(1);
  const a = created.body.id as string;
  const cell = (await cells("shelf", a))[0];
  const placed = await call(h, "POST", `/albums/${a}:set-cells`, {
    body: { changes: [{ cell_id: cell.id, expected_item_id: null, item_id: first }] },
  });
  expect(placed.status, JSON.stringify(placed.body)).toBe(200);
  await publish("shelf", a);
  const original = await exported("shelf", a);
  expect(original.entries.map((e: { key: string; media_type: string }) => [e.key, e.media_type])).toEqual([
    ["vehicle.drive", "image/png"],
    ["vehicle.portrait", "image/jpeg"],
  ]);
  expect(original.selections).toEqual([
    {
      position: "vehicle",
      product_id: "appearance",
      item_id: first,
      outputs: [
        { role: "drive", key: "vehicle.drive", item_id: drive },
        { role: "portrait", key: "vehicle.portrait", item_id: portrait },
      ],
    },
  ]);
  const copy = await call(h, "POST", `/albums/${a}:copy`, { body: { name: "修订册" } });
  expect(copy.status).toBe(201);
  const b = copy.body.id as string;
  const stale = await reviewTag("shelf", b);
  const replacement = await call(h, "POST", `/albums/${b}:set-cells`, {
    body: { changes: [{ cell_id: (await cells("shelf", b))[0].id, expected_item_id: first, item_id: second }] },
  });
  expect(replacement.status, JSON.stringify(replacement.body)).toBe(200);
  for (const ifMatch of [stale, "*", (await head("shelf", b)).etag as string]) {
    const conflict = await call(h, "POST", `/albums/${b}:publish`, { ifMatch });
    expect(conflict.status, JSON.stringify(conflict.body)).toBe(412);
  }
  await publish("shelf", b);
  const revised = await exported("shelf", b);
  expect(revised.entries.find((e: { key: string }) => e.key === "vehicle.drive").sha256).toBe(
    original.entries.find((e: { key: string }) => e.key === "vehicle.drive").sha256,
  );
  expect(revised.entries.find((e: { key: string }) => e.key === "vehicle.portrait").item_id).toBe(revisedPortrait);
  expect(await exported("shelf", a)).toEqual(original);
  const replay = () => call(h, "POST", `/albums/${b}:export`, { body: {}, idempotencyKey: "export-exact-release" });
  const queued = await replay();
  expect(queued.status, JSON.stringify(queued.body)).toBe(202);
  expect((await replay()).body.id).toBe(queued.body.id);
  const task = await settled(h, queued.body.id);
  const read = () =>
    h.app.inject({
      method: "GET",
      url: `/api/games/shelf/jobs/${task.id}/files/${task.result.files[0].name}`,
      headers: HOST,
    });
  expect((await read()).statusCode).toBe(200);
  const old = await head("shelf", b);
  expect((await call(h, "POST", `/albums/${b}:withdraw`, { ifMatch: "*" })).status).toBe(412);
  const withdrawn = await call(h, "POST", `/albums/${b}:withdraw`, { ifMatch: old.etag as string });
  expect(withdrawn.status).toBe(200);
  expect(withdrawn.body.archives).toEqual([]);
  expect((await read()).statusCode).toBe(409);
  expect((await replay()).body.code).toBe("ALBUM_CHANGED");
  await publish("shelf", b);
  expect((await head("shelf", b)).body.revision).toBe(old.body.revision + 2);
  expect((await read()).statusCode).toBe(409);
  expect((await replay()).body.code).toBe("ALBUM_CHANGED");
  expect((await exported("shelf", b)).entries).toEqual(revised.entries);
  const deletion = await call(h, "DELETE", `/items/${drive}`);
  expect(deletion.status).toBe(409);
  expect(deletion.body.code).toBe("ITEM_HAS_HOLDERS");
});

test("source attributes govern candidates and manual placement, while another game selects a direct image", async () => {
  const wrong = await imported("shelf", "wrong-width", "picture", [], 8);
  const right = await imported("shelf", "right-width");
  const invalid = await imported("shelf", "invalid-combo", "appearance", [
    { role: "drive", item_id: wrong },
    { role: "portrait", item_id: right },
  ]);
  const created = await call(h, "POST", "/albums", {
    body: { name: "不合规格", exporter: "asset-pack", contract_digest: grouped.digest },
  });
  const cell = (await cells("shelf", created.body.id))[0];
  const rejected = await call(h, "POST", `/albums/${created.body.id}:set-cells`, {
    body: { changes: [{ cell_id: cell.id, expected_item_id: null, item_id: invalid }] },
  });
  expect(rejected.status, JSON.stringify(rejected.body)).toBe(409);
  expect(rejected.body.code).toBe("ALBUM_CELL_CONFLICT");
  expect(rejected.body.conflicts).toEqual([
    expect.objectContaining({ cell_id: cell.id, reason_code: "CELL_SPEC_MISMATCH" }),
  ]);
  expect((await cells("shelf", created.body.id))[0].item).toBeNull();
  const imageId = await imported("single-image", "cover");
  const simple = await call(h, "POST", "/albums", {
    game: "single-image",
    body: { name: "单张图", exporter: "asset-pack", contract_digest: single.digest },
  });
  const simpleCell = (await cells("single-image", simple.body.id))[0];
  const placed = await call(h, "POST", `/albums/${simple.body.id}:set-cells`, {
    game: "single-image",
    body: { changes: [{ cell_id: simpleCell.id, expected_item_id: null, item_id: imageId }] },
  });
  expect(placed.status, JSON.stringify(placed.body)).toBe(200);
  await publish("single-image", simple.body.id);
  expect((await exported("single-image", simple.body.id)).selections).toEqual([
    {
      position: "cover",
      product_id: "picture",
      item_id: imageId,
      outputs: [{ role: "main", key: "cover", item_id: imageId }],
    },
  ]);
});

test("A12 validates the projected shared output before preview and write, including a coordinated change", async () => {
  const album = await call(h, "POST", "/albums", {
    game: "shelf",
    body: { name: "共享", exporter: "asset-pack", contract_digest: shared.digest },
  });
  const id = album.body.id;
  const [left, right] = await cells("shelf", id);
  const a = await imported("shelf", "shared-a");
  const b = await imported("shelf", "shared-b");
  const drives = new Map([
    ["left", await imported("shelf", "left-image")],
    ["right", await imported("shelf", "right-image")],
  ]);
  const make = async (side: string, portrait: string) =>
    imported("shelf", side + portrait, "appearance", [
      { role: "drive", item_id: drives.get(side) as string },
      { role: "portrait", item_id: portrait },
    ]);
  const first = await make("left", a);
  const second = await make("right", a);
  const newLeft = await make("left", b);
  const newRight = await make("right", b);
  const set = (changes: object[], preview = false) =>
    call(h, "POST", `/albums/${id}:set-cells?validate_only=${preview}`, { game: "shelf", body: { changes } });
  const put = [
    { cell_id: left.id, expected_item_id: null, item_id: first },
    { cell_id: right.id, expected_item_id: null, item_id: second },
  ];
  expect((await set(put)).status).toBe(200);
  const change = [
    { cell_id: left.id, expected_item_id: first, item_id: newLeft },
    { cell_id: right.id, expected_item_id: second, item_id: newRight },
  ];
  for (const preview of [true, false]) {
    const conflict = await set(change.slice(0, 1), preview);
    expect(conflict.status).toBe(422);
    expect(conflict.body.errors[0].message).toMatch(/left.*portrait.*right.*portrait/);
  }
  expect((await set(change, true)).status).toBe(200);
  expect((await set(change)).status).toBe(200);
  await publish("shelf", id);
  expect((await exported("shelf", id)).entries).toHaveLength(3);
});

test("publish refuses an ABA edit during packing, a corrupt candidate and corrupt archive reads", async () => {
  const game = "single-image";
  const a = await imported(game, "release-a"),
    b = await imported(game, "release-b");
  const draft = await call(h, "POST", "/albums", {
    game,
    body: { name: "审核与归档", exporter: "asset-pack", contract_digest: single.digest },
  });
  const id = draft.body.id;
  const cell_id = (await cells(game, id))[0].id;
  const place = async (expected_item_id: string | null, item_id: string | null) => {
    const r = await call(h, "POST", `/albums/${id}:set-cells`, {
      game,
      body: { changes: [{ cell_id, expected_item_id, item_id }] },
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
  };
  await place(null, a);
  const attempt = async () => {
    const submitted = await call(h, "POST", `/albums/${id}:publish`, { game, ifMatch: await reviewTag(game, id) });
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(202);
    const job = await settled(h, submitted.body.id, game);
    expect(job.state, JSON.stringify(job)).toBe("FAILED");
    expect((await head(game, id)).body).toMatchObject({ state: "DRAFT", archives: [], revision: 0 });
    return job.failure.code;
  };
  const put = h.storage.putIfAbsent.bind(h.storage);
  const spy = vi.spyOn(h.storage, "putIfAbsent").mockImplementationOnce(async (...args) => {
    const outcome = await put(...args);
    await place(a, b);
    await place(b, a);
    return outcome;
  });
  try {
    expect(await attempt()).toBe("ALBUM_CHANGED");
  } finally {
    spy.mockRestore();
  }
  const corrupt = () => vi.spyOn(h.storage, "readBytes").mockResolvedValueOnce(new Uint8Array([0]));
  const candidate = corrupt();
  try {
    expect(await attempt()).toBe("EXPORT_OUTPUT_INVALID");
  } finally {
    candidate.mockRestore();
  }
  await publish(game, id);
  const archive = corrupt();
  try {
    const submitted = await call(h, "POST", `/albums/${id}:export`, { game, body: {} });
    const job = await settled(h, submitted.body.id, game);
    expect(job.failure?.code).toBe("EXPORT_OUTPUT_INVALID");
  } finally {
    archive.mockRestore();
  }
  await exported(game, id);
  const released = await head(game, id);
  const withdraw = await call(h, "POST", `/albums/${id}:withdraw`, { game, ifMatch: released.etag as string });
  expect(withdraw.status).toBe(200);
  // 撤回删除该修订的发布记录并解除它对件的保护（ADR-0026「正式发布与撤回」，用户「撤回时一并清掉」）；
  // 归档再无修订引用，台账记下时刻，交给 albums.reclaim_archives。件不在册上、也没有发布记录引用，可以移入回收站。
  expect((await h.sql.query("SELECT 1 FROM albums.releases WHERE album_id = $1", [id])).rowCount).toBe(0);
  const withdrawn = (released.body.archives as { sha256: string }[]).map((a) => a.sha256);
  expect(withdrawn.length).toBeGreaterThan(0);
  const ledger = await h.sql.query("SELECT unreferenced_since FROM albums.archives WHERE sha256 = ANY($1)", [
    withdrawn,
  ]);
  expect(ledger.rowCount).toBe(new Set(withdrawn).size);
  expect(ledger.rows.every((r: { unreferenced_since: Date | null }) => r.unreferenced_since !== null)).toBe(true);
  await place(a, null);
  const deletion = await call(h, "DELETE", `/items/${a}`, { game });
  expect(deletion.status, JSON.stringify(deletion.body)).toBe(204);
});

test("a pre-archive release stays frozen but can be trashed by exact revision and restored as a draft", async () => {
  const game = "single-image";
  const created = await call(h, "POST", "/albums", {
    game,
    body: { name: "旧发布", exporter: "asset-pack", contract_digest: single.digest },
  });
  const id = created.body.id;
  const cell = (await cells(game, id))[0];
  const item = await imported(game, "frozen");
  const placed = await call(h, "POST", `/albums/${id}:set-cells`, {
    game,
    body: { changes: [{ cell_id: cell.id, expected_item_id: null, item_id: item }] },
  });
  expect(placed.status).toBe(200);
  // 在临时测试库还原迁移前的册头。旧修订没有归档记录。
  await h.sql.query("UPDATE albums.albums SET state='PUBLISHED', published_at=now(),revision=1 WHERE id=$1", [id]);
  const old = await head(game, id);
  expect(old.body).toMatchObject({
    archives: [],
    actions: { copy: { allowed: true }, withdraw: { allowed: false }, delete: { allowed: true } },
  });
  const ifMatch = old.etag as string;
  expect((await call(h, "POST", `/albums/${id}:export`, { game, body: {} })).body.code).toBe("ALBUM_CHANGED");
  expect((await call(h, "POST", `/albums/${id}:withdraw`, { game, ifMatch })).body.code).toBe("ALBUM_CHANGED");
  expect((await call(h, "DELETE", `/albums/${id}`, { game, ifMatch: "*" })).status).toBe(412);
  const copy = await call(h, "POST", `/albums/${id}:copy`, { game, body: { name: "新草稿" } });
  expect(copy.body).toMatchObject({ state: "DRAFT", archives: [] });
  await publish(game, copy.body.id);
  expect((await head(game, id)).body).toEqual(old.body);
  expect((await call(h, "DELETE", `/albums/${id}`, { game, ifMatch })).status).toBe(204);
  const restored = await call(h, "POST", "/trash-entries:batch-restore", {
    game,
    body: { entries: [{ kind: "ALBUM", id, deletion_generation: 1 }] },
  });
  expect(restored.status).toBe(207);
  expect(restored.body.results).toEqual([{ id, status: 200, output: { cleared_cells: [] } }]);
  expect((await head(game, id)).body).toMatchObject({ state: "DRAFT", archives: [] });
  expect((await cells(game, id))[0].item.id).toBe(item);
});

test("A6 and A20 protect output keys, direct extras reach the archive without becoming game selections", async () => {
  const game = "shelf";
  const created = await call(h, "POST", "/albums", {
    game,
    body: { name: "储备", exporter: "asset-pack", contract_digest: grouped.digest },
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const a = created.body.id;
  const required = contractPositions(grouped, [image, combo])[0]?.slot;
  if (!required) throw Error("Missing contract position");
  const setup = (name: string, product_id: string) => ({
    slots: [
      {
        id: created.body.slots[0].id,
        name: required.name,
        requirements: [{ product_id: required.product_id, count: 1 }],
      },
      { name, requirements: [{ product_id, count: 1 }] },
    ],
  });
  for (const [name, product_id, status] of [
    ["vehicle.drive", "picture", 422],
    ["bonus", "appearance", 422],
    ["bonus", "picture", 200],
  ] as const) {
    const preview = await call(h, "POST", `/albums/${a}:set-slots?validate_only=true`, {
      game,
      body: setup(name, product_id),
    });
    expect(preview.status, JSON.stringify(preview.body)).toBe(status);
    const manifest = {
      format: "erp4.slot-manifest/1",
      game_id: game,
      pack: "spare",
      contract_digest: grouped.digest,
      slots: [required, { name, product_id, spec: product_id === "picture" ? { width: 4 } : required.spec }],
    };
    const cli = await call(h, "POST", "/albums:apply-manifest?validate_only=true", {
      game,
      body: { exporter: "asset-pack", manifest },
    });
    expect(cli.status, JSON.stringify(cli.body)).toBe(status);
  }
  const changed = await call(h, "POST", `/albums/${a}:set-slots`, {
    game,
    ifMatch: (await head(game, a)).etag as string,
    body: setup("bonus", "picture"),
  });
  expect(changed.status, JSON.stringify(changed.body)).toBe(200);
  const drive = await imported(game, "spare-drive");
  const portrait = await imported(game, "spare-portrait");
  const pick = await imported(game, "spare-model", "appearance", [
    { role: "drive", item_id: drive },
    { role: "portrait", item_id: portrait },
  ]);
  const bonus = await imported(game, "spare-extra");
  const [main, extra] = await cells(game, a);
  const placed = await call(h, "POST", `/albums/${a}:set-cells`, {
    game,
    body: {
      changes: [
        { cell_id: main.id, expected_item_id: null, item_id: pick },
        { cell_id: extra.id, expected_item_id: null, item_id: bonus },
      ],
    },
  });
  expect(placed.status, JSON.stringify(placed.body)).toBe(200);
  await publish(game, a);
  const pack = await exported(game, a);
  expect(pack.entries).toHaveLength(3);
  expect(pack.entries).toContainEqual(expect.objectContaining({ key: "bonus", item_id: bonus, product_id: "picture" }));
  expect(pack.selections).toMatchObject([{ position: "vehicle", item_id: pick }]);
});
