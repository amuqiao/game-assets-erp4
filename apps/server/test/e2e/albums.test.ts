// The M3 main chain through the real processes (ADR-0037 §1, ADR-0026): draw cards → create an album → allocate it
// (If-Match, idempotency key) → apply the plan (validate_only first; revision + 1) → publish → export twice (the two
// Jobs' files byte for byte the same) → an export accepted while the worker is stopped, the album withdrawn before it
// runs → ALBUM_CHANGED. Only that the chain is connected; the rules along it are covered by unit and integration.
import { afterAll, beforeAll, expect, test } from "vitest";
import { type GameClient, gameClient, type Json } from "./client.ts";
import { type BackendProcesses, startBackend } from "./processes.ts";

let backend: BackendProcesses;
let api: GameClient;

beforeAll(async () => {
  backend = await startBackend({ readyTimeoutMs: 90_000 });
  api = gameClient(backend, "card-lab");
});

afterAll(async () => {
  await backend?.stop();
});

test("draw → album → allocate → apply → publish → export twice → withdraw before an export runs", async () => {
  const { call, json, settled, produce } = api;

  // Cards for a small album: four draws of five.
  for (const seed of [101, 102, 103, 104])
    await produce("card_lab.card_draw", { seed, count: 5 }, `e2e-album-draw-${seed}`);

  // A2: two slots of three cards.
  const created = await json("POST", "/albums", {
    name: "e2e 册",
    exporter: "zip",
    slots: [
      { name: "第 1 关", requirements: [{ product_id: "card", count: 3 }] },
      { name: "第 2 关", requirements: [{ product_id: "card", count: 3 }] },
    ],
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const albumId = created.body.id as string;
  const path = `/albums/${albumId}`;
  const cells = (await json("GET", `${path}/cells`)).body.cells as Json[];
  expect(cells).toHaveLength(6);
  expect(cells.every((c) => c.item === null)).toBe(true);

  // A14: the default allocator, under If-Match and an idempotency key; the plan is the Job's result (J2).
  const allocated = await json(
    "POST",
    `${path}:allocate`,
    { mode: "EMPTY_ONLY" },
    { "if-match": created.etag as string, "idempotency-key": "e2e-album-allocate" },
  );
  expect(allocated.status, JSON.stringify(allocated.body)).toBe(202);
  expect(allocated.body.target).toMatchObject({ kind: "ALBUM", id: albumId, action: "allocate" });
  const plan = await settled(allocated.body.id);
  expect(plan.state, JSON.stringify(plan.failure)).toBe("SUCCEEDED");
  const assignments = plan.result.assignments as Json[];
  expect(assignments.map((a) => a.cell_id).sort()).toEqual(cells.map((c) => c.id).sort());
  expect(assignments.every((a) => a.item_id !== null)).toBe(true);
  expect(new Set(assignments.map((a) => a.item_id)).size).toBe(6);

  // A16: validate_only first (nothing written), then the plan applied; the revision goes up by one.
  const before = await json("GET", path);
  const revision = before.body.revision as number;
  const ifMatch = { "if-match": before.etag as string };
  const checked = await json("POST", `${path}:apply-plan?validate_only=true`, { job_id: plan.id }, ifMatch);
  expect(checked).toMatchObject({ status: 200, body: { ok: true } });
  expect((await json("GET", path)).body.revision).toBe(revision);
  const applied = await json("POST", `${path}:apply-plan`, { job_id: plan.id }, ifMatch);
  expect(applied.status, JSON.stringify(applied.body)).toBe(200);
  expect(applied.body.revision).toBe(revision + 1);
  const filled = (await json("GET", `${path}/cells`)).body.cells as Json[];
  expect(Object.fromEntries(filled.map((c) => [c.id, c.item?.id]))).toEqual(
    Object.fromEntries(assignments.map((a) => [a.cell_id, a.item_id])),
  );

  // A8: publish the full draft.
  const published = await json("POST", `${path}:publish`, undefined, { "if-match": applied.etag as string });
  expect(published.status, JSON.stringify(published.body)).toBe(200);
  expect(published.body).toMatchObject({ state: "PUBLISHED", revision: revision + 2 });

  // A17 twice → two Jobs whose files (J12) are the same bytes.
  const exportOnce = async (key: string) => {
    const accepted = await json("POST", `${path}:export`, { format: "zip" }, { "idempotency-key": key });
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(202);
    const job = await settled(accepted.body.id);
    expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
    const files = job.result.files as Json[];
    expect(files).toHaveLength(1);
    const file = files[0] as Json;
    const download = await call("GET", `/jobs/${job.id}/files/${encodeURIComponent(file.name)}`);
    expect(download.status).toBe(200);
    expect(download.headers.get("content-type")).toBe("application/zip");
    return { id: job.id as string, bytes: Buffer.from(await download.arrayBuffer()) };
  };
  const first = await exportOnce("e2e-album-export-1");
  const second = await exportOnce("e2e-album-export-2");
  expect(second.id).not.toBe(first.id);
  expect(first.bytes.length).toBeGreaterThan(0);
  expect(second.bytes.equals(first.bytes)).toBe(true);

  // An export accepted while no worker runs stays queued; the album is withdrawn before it runs → ALBUM_CHANGED.
  await backend.stopWorker();
  const late = await json("POST", `${path}:export`, { format: "zip" }, { "idempotency-key": "e2e-album-export-3" });
  expect(late.status, JSON.stringify(late.body)).toBe(202);
  const head = await json("GET", path);
  const withdrawn = await json("POST", `${path}:withdraw`, undefined, { "if-match": head.etag as string });
  expect(withdrawn.status, JSON.stringify(withdrawn.body)).toBe(200);
  expect(withdrawn.body.state).toBe("DRAFT");
  backend.startWorker();
  const failed = await settled(late.body.id, 90_000);
  expect(failed.state).toBe("FAILED");
  expect(failed.failure).toMatchObject({ code: "ALBUM_CHANGED", retryable: false });
});
