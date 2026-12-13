// Allocation and plans on PostgreSQL with the worker in this process (ADR-0026 §3, ADR-0040 A14, A16): the default
// rule and recommended_first with the platform filling products the chosen allocator does not cover; candidates matched
// before limited (a large stock reads only T per selector) and ALLOCATION_TOO_LARGE only past selectors × T; an ALL
// swap that applies; outputs breaking "exactly one per target" fail with ALLOCATION_RESULT_INVALID; applying is
// atomic, voided whole when the album moved (a second application, a concurrent `:set-cells`), revision +1 and
// audited; the object-action checks (`If-Match`, replay, validate_only, published) and plan validity.
import { type AllocationInput, type AllocationOutput, type AllocatorDeclaration, curveAllocator } from "@erp4/sdk";
import { afterAll, beforeAll, expect, test } from "vitest";
import {
  type AlbumsHarness,
  allocate,
  call,
  cellsOf,
  createAlbum,
  createItems,
  etagOf,
  GAME,
  openAlbumsHarness,
  place,
  settled,
  shelfGame,
} from "./albums-harness.ts";

/** What the scripted allocator answers for the next allocation (null: recommended order like the platform). */
let script: ((input: AllocationInput) => AllocationOutput) | null = null;
const seen: AllocationInput[] = [];

/** A deck allocator the test steers (covers only `deck`, so the platform fills `card` targets). */
const scripted: AllocatorDeclaration = {
  id: "scripted",
  title: "脚本",
  description: "测试按需返回",
  products: ["deck"],
  allocate: (input) => {
    seen.push(input);
    if (script !== null) return script(input);
    const targets = input.slots.flatMap((s) => s.cells.filter((c) => c.target));
    return {
      assignments: targets.map((c, i) => ({
        cell_id: c.cell_id,
        item_id: input.candidates[i]?.item_id ?? null,
        empty_reason: input.candidates[i] === undefined ? { code: "NONE", message: "无" } : null,
      })),
    };
  },
};

/** The same, covering skins (its candidates carry the slot names and conditions the allocator is handed). */
const scriptedSkins: AllocatorDeclaration = { ...scripted, id: "scripted_skin", products: ["skin"] };

/** The same, covering cards (to script ALL swaps and broken outputs on card cells). */
const scriptedCards: AllocatorDeclaration = { ...scripted, id: "scripted_cards", products: ["card"] };

const srCurve = curveAllocator({
  id: "sr_curve",
  title: "超稀有曲线",
  description: "每张卡都要 SR",
  curve: { product: "card", initial: [], cycle: [{ key: "sr", match: { attributes: { rarity: "SR" } } }] },
});
/** The SR curve, recording what it receives. */
const recordingCurve: AllocatorDeclaration = {
  ...srCurve,
  allocate: (input) => {
    seen.push(input);
    return srCurve.allocate(input);
  },
};

/** Two rows with different conditions: two selectors of T each. */
const twoRows = curveAllocator({
  id: "two_rows",
  title: "两行",
  description: "N 与 SR 交替",
  curve: {
    product: "card",
    initial: [],
    cycle: [
      { key: "n", match: { attributes: { rarity: "N" } } },
      { key: "sr", match: { attributes: { rarity: "SR" } } },
    ],
  },
});

let h: AlbumsHarness;
/** The failed allocation of the ALLOCATION_TOO_LARGE test (a plan that is not ready). */
let failedJob: { id: string; album: string } | undefined;
beforeAll(async () => {
  h = await openAlbumsHarness({
    worker: true,
    games: [
      shelfGame({ slotted: true, allocators: [scripted, scriptedCards, scriptedSkins, recordingCurve, twoRows] }),
    ],
  });
});
afterAll(() => h.close());

const applyPlan = async (albumId: string, jobId: string, options: { validateOnly?: boolean; ifMatch?: string } = {}) =>
  call(h, "POST", `/albums/${albumId}:apply-plan${options.validateOnly === true ? "?validate_only=true" : ""}`, {
    body: { job_id: jobId },
    ...(options.ifMatch === undefined && options.validateOnly === true
      ? {}
      : { ifMatch: options.ifMatch ?? (await etagOf(h, albumId)) }),
  });

test("default rule, recommended_first and the platform filling uncovered products; apply writes, +1, audited", async () => {
  // Separate transactions, so their creation times differ (one transaction shares `now()`).
  const [older] = await createItems(h, "card", [{ name: "旧" }]);
  const [newer] = await createItems(h, "card", [{ name: "新" }]);
  const [rec, held] = await createItems(h, "card", [{ name: "推荐", recommended: true }, { name: "已放" }]);
  const album = await createAlbum(h, "推荐优先", [
    { name: "第 1 位", requirements: [{ product_id: "card", count: 4 }] },
  ]);
  const cells = await cellsOf(h, album.id);
  expect((await place(h, album.id, [[cells[0]?.id as string, held as string]])).status).toBe(200);
  const job = await allocate(h, album.id, { mode: "EMPTY_ONLY" });
  expect(job.state).toBe("SUCCEEDED");
  expect(job.target).toEqual({ kind: "ALBUM", id: album.id, action: "allocate" });
  // No product has a default allocator: recommended_first, frozen in the basis with the revision.
  expect(job.basis).toMatchObject({ allocator: "recommended_first", album_revision: 0 });
  expect(job.params).toEqual({ album_id: album.id, mode: "EMPTY_ONLY" });
  expect(job.result).toEqual({
    album_revision: 0,
    mode: "EMPTY_ONLY",
    allocator: "recommended_first",
    assignments: [
      { cell_id: cells[1]?.id, from_item_id: null, item_id: rec, empty_reason: null },
      { cell_id: cells[2]?.id, from_item_id: null, item_id: newer, empty_reason: null },
      { cell_id: cells[3]?.id, from_item_id: null, item_id: older, empty_reason: null },
    ],
  });

  const checked = await applyPlan(album.id, job.id, { validateOnly: true });
  expect(checked).toMatchObject({ status: 200, body: { ok: true } });
  const applied = await applyPlan(album.id, job.id);
  expect(applied.status).toBe(200);
  expect(applied.body.revision).toBe(1);
  expect((await cellsOf(h, album.id)).map((c) => c.item?.id)).toEqual([held, rec, newer, older]);
  const audit = await h.sql.query<{ action: string; after: { job_id: string } }>(
    "SELECT action, after FROM audit.records WHERE object_id = $1 AND action = 'ALBUM_APPLY_PLAN'",
    [album.id],
  );
  expect(audit.rows.map((r) => r.after.job_id)).toEqual([job.id]);

  // The same plan again: the album moved on (revision 1, cells filled) — voided whole.
  const again = await applyPlan(album.id, job.id);
  expect(again.status).toBe(409);
  expect(again.body).toMatchObject({ code: "ALLOCATION_PLAN_STALE" });
  expect(again.body.conflicts.map((c: { reason_code: string }) => c.reason_code)).toEqual([
    "CELL_ITEM_CHANGED",
    "CELL_ITEM_CHANGED",
    "CELL_ITEM_CHANGED",
  ]);
});

test("a chosen allocator fills the products it covers; the platform fills the rest; deactivated never targets", async () => {
  const [deck] = await createItems(h, "deck", [{ name: "组" }]);
  const [card] = await createItems(h, "card", [{ name: "卡", recommended: true }]);
  const album = await createAlbum(h, "混合", [
    {
      name: "位",
      requirements: [
        { product_id: "card", count: 1 },
        { product_id: "deck", count: 1 },
      ],
    },
  ]);
  seen.length = 0;
  const job = await allocate(h, album.id, { mode: "EMPTY_ONLY", allocator: "scripted" });
  expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
  // The scripted allocator saw every cell with only its deck cell as target, and only deck candidates.
  const input = seen[0] as AllocationInput;
  expect(input.slots[0]?.cells.map((c) => [c.product, c.target])).toEqual([
    ["card", false],
    ["deck", true],
  ]);
  expect(input.candidates.map((c) => c.product)).toEqual(["deck"]);
  const cells = await cellsOf(h, album.id);
  expect(job.result.assignments.map((a: { cell_id: string; item_id: string }) => [a.cell_id, a.item_id])).toEqual([
    [cells[0]?.id, card],
    [cells[1]?.id, deck],
  ]);
});

test("matched before limited: a large stock reads only T per selector and never ALLOCATION_TOO_LARGE", async () => {
  // The two SR cards are the oldest of 30: reading the newest T first and matching after would find none.
  const sr = await createItems(h, "card", [
    { name: "SR 一", rarity: "SR" },
    { name: "SR 二", rarity: "SR" },
  ]);
  await createItems(
    h,
    "card",
    Array.from({ length: 28 }, (_, i) => ({ name: `N ${i}`, rarity: "N" as const })),
  );
  const album = await createAlbum(h, "超稀有", [{ name: "位", requirements: [{ product_id: "card", count: 2 }] }]);
  seen.length = 0;
  const job = await allocate(h, album.id, { mode: "EMPTY_ONLY", allocator: "sr_curve" });
  expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
  expect(seen[0]?.candidates.map((c) => c.item_id).sort()).toEqual([...sr].sort());
  expect(job.result.assignments.map((a: { item_id: string }) => a.item_id).sort()).toEqual([...sr].sort());
});

test("ALLOCATION_TOO_LARGE only when selectors × T exceeds 5000 (not retryable), nothing truncated", async () => {
  const album = await createAlbum(h, "大册", [{ name: "位", requirements: [{ product_id: "card", count: 2501 }] }]);
  const job = await allocate(h, album.id, { mode: "EMPTY_ONLY", allocator: "two_rows" });
  expect(job.state).toBe("FAILED");
  expect(job.failure).toMatchObject({ code: "ALLOCATION_TOO_LARGE", retryable: false });
  expect(job.failure.detail).toContain("5002");
  failedJob = { id: job.id, album: album.id };
});

test("ALL: a swap of two cells is a plan that applies (the unique constraint deferred for the writes)", async () => {
  // Recommended and newest: under ALL the album's items are candidates when they are among each selector's first T.
  const [x, y] = await createItems(h, "card", [
    { name: "X", recommended: true },
    { name: "Y", recommended: true },
  ]);
  const album = await createAlbum(h, "换位", [{ name: "位", requirements: [{ product_id: "card", count: 2 }] }]);
  const cells = await cellsOf(h, album.id);
  const [c0, c1] = [cells[0]?.id as string, cells[1]?.id as string];
  await place(h, album.id, [
    [c0, x as string],
    [c1, y as string],
  ]);
  script = () => ({
    assignments: [
      { cell_id: c0, item_id: y as string, empty_reason: null },
      { cell_id: c1, item_id: x as string, empty_reason: null },
    ],
  });
  try {
    const job = await allocate(h, album.id, { mode: "ALL", allocator: "scripted_cards" });
    expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
    expect(job.result.assignments).toEqual([
      { cell_id: c0, from_item_id: x, item_id: y, empty_reason: null },
      { cell_id: c1, from_item_id: y, item_id: x, empty_reason: null },
    ]);
    expect((await applyPlan(album.id, job.id)).status).toBe(200);
    expect((await cellsOf(h, album.id)).map((c) => c.item?.id)).toEqual([y, x]);
  } finally {
    script = null;
  }
});

test("a missing target, a repeated item and an item not among the candidates fail with ALLOCATION_RESULT_INVALID", async () => {
  const [a] = await createItems(h, "card", [{ name: "甲" }]);
  const album = await createAlbum(h, "坏输出", [{ name: "位", requirements: [{ product_id: "card", count: 2 }] }]);
  const cells = (await cellsOf(h, album.id)).map((c) => c.id);
  const outputs: Record<string, AllocationOutput> = {
    missing: { assignments: [{ cell_id: cells[0] as string, item_id: a as string, empty_reason: null }] },
    repeated: {
      assignments: cells.map((cell_id) => ({ cell_id, item_id: a as string, empty_reason: null })),
    },
    foreign: {
      assignments: cells.map((cell_id) => ({ cell_id, item_id: "not-a-candidate", empty_reason: null })),
    },
  };
  try {
    for (const [name, output] of Object.entries(outputs)) {
      script = () => output;
      const job = await allocate(h, album.id, { mode: "EMPTY_ONLY", allocator: "scripted_cards" });
      expect(job.state, name).toBe("FAILED");
      expect(job.failure, name).toMatchObject({ code: "ALLOCATION_RESULT_INVALID", retryable: false });
    }
  } finally {
    script = null;
  }
});

test("applying a plan and a concurrent :set-cells on the same cell: exactly one wins, the album stays consistent", async () => {
  const [planned, manual] = await createItems(h, "card", [{ name: "方案件", recommended: true }, { name: "手放" }]);
  const album = await createAlbum(h, "并发", [{ name: "位", requirements: [{ product_id: "card", count: 1 }] }]);
  const [cell] = await cellsOf(h, album.id);
  const job = await allocate(h, album.id, { mode: "EMPTY_ONLY" });
  expect(job.result.assignments).toEqual([
    { cell_id: cell?.id, from_item_id: null, item_id: planned, empty_reason: null },
  ]);
  const etag = await etagOf(h, album.id);
  const [applied, manualSet] = await Promise.all([
    call(h, "POST", `/albums/${album.id}:apply-plan`, { body: { job_id: job.id }, ifMatch: etag }),
    place(h, album.id, [[cell?.id as string, manual as string]]),
  ]);
  const statuses = [applied.status, manualSet.status].sort();
  expect(statuses).toEqual([200, 409]);
  const [final] = await cellsOf(h, album.id);
  if (applied.status === 200) {
    expect(final?.item?.id).toBe(planned);
    expect(manualSet.body).toMatchObject({
      code: "ALBUM_CELL_CONFLICT",
      conflicts: [{ reason_code: "CELL_ITEM_CHANGED" }],
    });
  } else {
    expect(final?.item?.id).toBe(manual);
    expect(applied.body).toMatchObject({
      code: "ALLOCATION_PLAN_STALE",
      conflicts: [{ reason_code: "CELL_ITEM_CHANGED", actual_item_id: manual }],
    });
  }
});

test("a planned item put by hand into a cell the plan does not touch is ITEM_ALREADY_IN_ALBUM", async () => {
  const [x, a] = await createItems(h, "card", [{ name: "原件" }, { name: "甲", recommended: true }]);
  const album = await createAlbum(h, "后来手放", [{ name: "位", requirements: [{ product_id: "card", count: 2 }] }]);
  const cells = await cellsOf(h, album.id);
  const [c0, c1] = [cells[0]?.id as string, cells[1]?.id as string];
  await place(h, album.id, [[c0, x as string]]);
  const job = await allocate(h, album.id, { mode: "EMPTY_ONLY" });
  expect(job.result.assignments).toEqual([{ cell_id: c1, from_item_id: null, item_id: a, empty_reason: null }]);
  // By hand, `a` replaces the item of the cell the plan does not touch.
  const replaced = await call(h, "POST", `/albums/${album.id}:set-cells`, {
    body: { changes: [{ cell_id: c0, expected_item_id: x, item_id: a }] },
  });
  expect(replaced.status).toBe(200);
  const stale = await applyPlan(album.id, job.id);
  expect(stale.status).toBe(409);
  expect(stale.body.conflicts).toEqual([
    { cell_id: c1, reason_code: "ITEM_ALREADY_IN_ALBUM", expected_item_id: null, actual_item_id: null },
  ]);
  expect((await cellsOf(h, album.id)).map((c) => c.item?.id ?? null)).toEqual([a, null]);
});

test("object-action checks: If-Match, validate_only, replay before the precheck, published, no cells; plan validity", async () => {
  const album = await createAlbum(h, "检查", [{ name: "位", requirements: [{ product_id: "card", count: 1 }] }]);
  const path = `/albums/${album.id}:allocate`;
  expect((await call(h, "POST", path, { body: { mode: "ALL" } })).status).toBe(428);
  expect((await call(h, "POST", path, { body: { mode: "ALL" }, ifMatch: '"stale"' })).status).toBe(412);
  const unknown = await call(h, "POST", path, { body: { mode: "ALL", allocator: "nope" }, ifMatch: album.etag });
  expect(unknown).toMatchObject({ status: 422, body: { code: "ALLOCATOR_NOT_FOUND" } });
  expect(await call(h, "POST", `${path}?validate_only=true`, { body: { mode: "ALL" } })).toMatchObject({
    status: 200,
    body: { ok: true },
  });

  const keyed = (ifMatch: string) =>
    h.app.inject({
      method: "POST",
      url: `/api/games/${GAME}${path}`,
      headers: { host: "127.0.0.1:5401", "x-client": "CLI", "if-match": ifMatch, "idempotency-key": "alloc-1" },
      payload: { mode: "EMPTY_ONLY" },
    });
  const first = await keyed(album.etag);
  expect(first.statusCode).toBe(202);
  expect(first.headers.location).toBe(`/api/games/${GAME}/jobs/${first.json().id}`);
  await settled(h, first.json().id);
  // The album changes (rename: revision +1): the replay still answers the accepted Job, before If-Match is checked.
  await call(h, "PATCH", `/albums/${album.id}`, { body: { name: "检查 2" }, ifMatch: album.etag });
  const replay = await keyed(album.etag);
  expect(replay.statusCode).toBe(200);
  expect(replay.headers["idempotency-replayed"]).toBe("true");
  expect(replay.json().id).toBe(first.json().id);

  const empty = await createAlbum(h, "空册", []);
  expect(
    await call(h, "POST", `/albums/${empty.id}:allocate`, { body: { mode: "ALL" }, ifMatch: empty.etag }),
  ).toMatchObject({
    status: 409,
    body: { code: "ALBUM_HAS_NO_CELLS" },
  });

  // Plan validity: a malformed id, another album's allocation, a Job of another type.
  const other = await createAlbum(h, "别的册", [{ name: "位", requirements: [{ product_id: "card", count: 1 }] }]);
  const otherJob = await allocate(h, other.id, { mode: "EMPTY_ONLY" });
  expect((await applyPlan(album.id, "nope")).body).toMatchObject({ code: "ALLOCATION_PLAN_INVALID" });
  expect((await applyPlan(album.id, otherJob.id)).body).toMatchObject({ code: "ALLOCATION_PLAN_INVALID" });
  if (failedJob === undefined) throw new Error("the ALLOCATION_TOO_LARGE test runs first");
  expect((await applyPlan(failedJob.album, failedJob.id)).body).toMatchObject({ code: "ALLOCATION_PLAN_NOT_READY" });
});

/** Slots named like items (a rotation names its `target` and `variant`, ADR-0044) with a spec that caps the height. */
async function skinAlbum(
  name: string,
  slots: readonly { name: string; max_height: number; target?: string; variant?: number }[],
) {
  const album = await createAlbum(
    h,
    name,
    slots.map((s) => ({ name: s.name, requirements: [{ product_id: "skin", count: 1 }] })),
  );
  for (const [i, s] of slots.entries())
    await h.sql.query("UPDATE albums.slots SET spec = $1, target = $3, variant = $4 WHERE id = $2", [
      JSON.stringify({ max_height: s.max_height }),
      album.slots[i]?.id,
      s.target ?? s.name,
      s.variant ?? 1,
    ]);
  return album;
}

test("slot names and conditions: named items first, conditions held, unnamed cells stay empty unless fill_unmatched", async () => {
  const [tall, short, shortOther, spare] = await createItems(h, "skin", [
    { name: "高车身", attributes: { target_slot: "car.body", height: 90 } },
    { name: "矮车身", attributes: { target_slot: "car.body", height: 20 } },
    { name: "矮车门", attributes: { target_slot: "car.door", height: 10 } },
    { name: "备用", attributes: { target_slot: "other", height: 5 } },
  ]);
  const album = await skinAlbum("皮肤册", [
    { name: "car.body", max_height: 30 },
    { name: "car.door.2", max_height: 30, target: "car.door", variant: 2 },
    { name: "car.wheel", max_height: 30 },
  ]);
  const cells = await cellsOf(h, album.id);

  // The tall body fails the 30 cap although it is named for the slot; the door's rotation takes its target's name; nothing is
  // named car.wheel, and fill is off for a product that declares a slot attribute.
  const strict = await allocate(h, album.id, { mode: "EMPTY_ONLY" });
  expect(strict.result).toMatchObject({
    assignments: [
      { cell_id: cells[0]?.id, item_id: short, empty_reason: null },
      { cell_id: cells[1]?.id, item_id: shortOther, empty_reason: null },
      { cell_id: cells[2]?.id, item_id: null, empty_reason: { code: "NO_CANDIDATE" } },
    ],
  });

  // fill_unmatched: the wheel takes any item that meets the conditions and is not used (the tall one never qualifies).
  const filled = await allocate(h, album.id, { mode: "EMPTY_ONLY", fill_unmatched: true });
  expect((filled.result as { assignments: { item_id: string | null }[] }).assignments.map((a) => a.item_id)).toEqual([
    short,
    shortOther,
    spare,
  ]);
  expect(tall).toBeDefined();
});

test("an allocator's pick that fails the slot's conditions is ALLOCATION_RESULT_INVALID", async () => {
  const [tall] = await createItems(h, "skin", [{ name: "过高", attributes: { target_slot: "bad", height: 99 } }]);
  const album = await skinAlbum("条件册", [{ name: "bad", max_height: 30 }]);
  const cells = await cellsOf(h, album.id);
  script = (input) => ({
    assignments: input.slots
      .flatMap((s) => s.cells.filter((c) => c.target))
      .map((c) => ({ cell_id: c.cell_id, item_id: tall as string, empty_reason: null })),
  });
  try {
    const job = await allocate(h, album.id, { mode: "EMPTY_ONLY", allocator: "scripted_skin" });
    expect(job.state).toBe("FAILED");
    expect(job.failure).toMatchObject({ code: "ALLOCATION_RESULT_INVALID" });
    expect(cells).toHaveLength(1);
  } finally {
    script = null;
  }
});
