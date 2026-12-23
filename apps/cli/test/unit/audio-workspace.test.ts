import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { run } from "../../src/main.ts";
import { API, io } from "./io.ts";

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
const base = `${API}/api/games/demo`;
const workspace = {
  directions: [{ id: "toy", style: "bright", cells: [{ key: "click", items: ["a", "b"], brief: "short" }] }],
  stars: ["a", "b"],
  combinations: [{ id: "x", choices: [{ key: "click", item_id: "a", direction_id: "toy" }] }],
  reviews: [],
};
const view = {
  activation: "active",
  design: { game_id: "demo", contract_id: "demo", cues: [{ key: "click", name: "click", purpose: "short" }] },
  eligible_ids: ["a", "b"],
  workspace,
};
beforeEach(() =>
  server.use(http.get(`${base}/audio-workspace`, () => HttpResponse.json(view, { headers: { ETag: '"v1"' } }))),
);
function execute(...args: string[]) {
  const t = io();
  return run(["audio", ...args, "--json"], t.value).then((code) => ({ ...t, code }));
}
test("batch preview freezes purpose, direction and revision without starting a job", async () => {
  let validated: unknown;
  server.use(
    http.post(`${base}/jobs`, async ({ request }) => {
      if (new URL(request.url).searchParams.get("validate_only") !== "true")
        return new HttpResponse(null, { status: 400 });
      validated = await request.json();
      return HttpResponse.json({ ok: true });
    }),
  );
  const t = await execute("batch", "demo", "toy", "--entry", "click=tap", "--rounds", "2", "--dry-run");
  expect(t.code).toBe(0);
  expect(validated).toEqual({ type: "demo.audio_batch", params: JSON.parse(t.out[0] ?? "") });
  expect(JSON.parse(t.out[0] ?? "")).toMatchObject({
    rounds: 2,
    activation: "active",
    style: "bright",
    entries: [{ brief: "short", key: "click", preset: "tap" }],
  });
});
test("two stars in one cell cannot be silently resolved", async () => {
  const t = await execute("mix", "demo", "new", "--from-stars");
  expect(t.code).toBe(2);
  expect(t.err.join("")).toContain("同一用途");
});
test("a concurrent edit stops selection with no blind retry", async () => {
  let count = 0;
  let match: string | null = null;
  server.use(
    http.put(`${base}/audio-workspace`, ({ request }) => {
      count++;
      match = request.headers.get("If-Match");
      return HttpResponse.json({ title: "Conflict", status: 412, code: "STALE" }, { status: 412 });
    }),
  );
  const t = await execute("star", "demo", "a", "--remove");
  expect(t.code).toBe(1);
  expect(count).toBe(1);
  expect(match).toBe('"v1"');
});
test("external imports preserve the source and link only the conformed item", async () => {
  const file = io({ binaries: { "one.ogg": new Uint8Array([1, 2]) } });
  let metadata: unknown;
  let params: unknown;
  let saved: unknown;
  server.use(
    http.get(`${base}/exporters`, () =>
      HttpResponse.json({
        items: [
          {
            contracts: [
              {
                id: "demo",
                slots: [
                  {
                    outputs: [{ key: "click", role: "main", product_id: "audio", spec: { type: "SFX", loop: false } }],
                  },
                ],
              },
            ],
          },
        ],
      }),
    ),
    http.post(`${base}/items:import`, async ({ request }) => {
      const form = await request.formData();
      metadata = JSON.parse(String(form.get("metadata")));
      return HttpResponse.json({ id: "raw" });
    }),
    http.post(`${base}/jobs`, async ({ request }) => {
      params = await request.json();
      return HttpResponse.json({ id: "job" });
    }),
    http.get(`${base}/jobs/job`, () =>
      HttpResponse.json({ id: "job", state: "SUCCEEDED", result: { items: [{ item_id: "candidate" }] } }),
    ),
    http.put(`${base}/audio-workspace`, async ({ request }) => {
      saved = await request.json();
      return HttpResponse.json(view);
    }),
  );
  const code = await run(
    ["audio", "import", "demo", "toy", "click", "one.ogg", "--origin", "self", "--json"],
    file.value,
  );
  expect(code, file.err.join("")).toBe(0);
  expect(metadata).toMatchObject({ attributes: { target_slot: "click", origin: "self", type: "SFX" } });
  expect(params).toMatchObject({ type: "demo.audio_conform", params: { derived_from: ["raw"], target_slot: "click" } });
  expect(saved).toMatchObject({
    activation: "active",
    workspace: { directions: [{ cells: [{ items: ["a", "b", "candidate"] }] }] },
  });
});

test("invalid import timeout cannot write the source", async () => {
  const t = await execute("import", "demo", "toy", "click", "one.ogg", "--origin", "self", "--timeout", "bad");
  expect(t.code).toBe(2);
});

test("repeated external import reuses both source identity and conformance job", async () => {
  const sourceKeys: string[] = [],
    jobKeys: (string | null)[] = [];
  server.use(
    http.get(`${base}/exporters`, () =>
      HttpResponse.json({
        items: [
          {
            contracts: [
              {
                id: "demo",
                slots: [
                  {
                    outputs: [{ key: "click", role: "main", product_id: "audio", spec: { type: "SFX", loop: false } }],
                  },
                ],
              },
            ],
          },
        ],
      }),
    ),
    http.post(`${base}/items:import`, async ({ request }) => {
      const form = await request.formData();
      sourceKeys.push(JSON.parse(String(form.get("metadata"))).import_key);
      return HttpResponse.json({ id: "raw" });
    }),
    http.post(`${base}/jobs`, ({ request }) => {
      jobKeys.push(request.headers.get("Idempotency-Key"));
      return HttpResponse.json({ id: "job" });
    }),
    http.get(`${base}/jobs/job`, () =>
      HttpResponse.json({ id: "job", state: "SUCCEEDED", result: { items: [{ item_id: "candidate" }] } }),
    ),
    http.put(`${base}/audio-workspace`, () => HttpResponse.json(view)),
  );
  for (let n = 0; n < 2; n++) {
    const t = io({ binaries: { "one.ogg": new Uint8Array([1, 2]) } });
    expect(
      await run(["audio", "import", "demo", "toy", "click", "one.ogg", "--origin", "self", "--json"], t.value),
      t.err.join(""),
    ).toBe(0);
  }
  expect(new Set(sourceKeys).size).toBe(1);
  expect(new Set(jobKeys).size).toBe(1);
  expect(jobKeys[0]).toBeTruthy();
});

function albumFixtures(drift = false) {
  const album = {
    id: "album",
    state: "DRAFT",
    manifest: { contract_digest: "contract" },
    slots: [
      { id: "click-slot", target: "click" },
      { id: "music-slot", target: "music" },
    ],
  };
  const cells = [
    { id: "click-cell", slot_id: "click-slot", product_id: "audio", item: { id: "old" } },
    { id: "music-cell", slot_id: "music-slot", product_id: "audio", item: { id: "music" } },
    { id: "art-cell", slot_id: "art-slot", product_id: "skin_image", item: { id: "art" } },
  ];
  let written = false;
  const mutations: { query: string; body: unknown }[] = [];
  server.use(
    http.get(`${base}/exporters`, () =>
      HttpResponse.json({ items: [{ contracts: [{ id: "demo", digest: "contract" }] }] }),
    ),
    http.get(`${base}/albums/album`, () => HttpResponse.json(album)),
    http.get(`${base}/albums/album/cells`, () =>
      HttpResponse.json({
        review_digest: written ? "after" : "before",
        cells: cells.map((c) => ({
          ...c,
          item: {
            id:
              written && c.id === "click-cell"
                ? "a"
                : written && drift && c.id === "music-cell"
                  ? "concurrent"
                  : c.item.id,
          },
        })),
      }),
    ),
    http.post(`${base}/albums/album:set-cells`, async ({ request }) => {
      const query = new URL(request.url).search;
      mutations.push({ query, body: await request.json() });
      if (!query) written = true;
      return HttpResponse.json({});
    }),
  );
  return mutations;
}
test("apply requires the inspected plan and preserves unrelated artwork and music", async () => {
  const mutations = albumFixtures();
  const inspected = await execute("apply", "demo", "x", "album");
  expect(inspected.code).toBe(0);
  const plan = JSON.parse(inspected.out[0] ?? "").plan;
  const stale = await execute("apply", "demo", "x", "album", "--confirm", "wrong");
  expect(stale.code).toBe(1);
  expect(mutations).toHaveLength(1);
  const confirmed = await execute("apply", "demo", "x", "album", "--confirm", plan);
  expect(confirmed.code, confirmed.err.join("")).toBe(0);
  expect(mutations).toEqual([
    {
      query: "?validate_only=true",
      body: { changes: [{ cell_id: "click-cell", expected_item_id: "old", item_id: "a" }] },
    },
    { query: "", body: { changes: [{ cell_id: "click-cell", expected_item_id: "old", item_id: "a" }] } },
  ]);
  expect(JSON.parse(confirmed.out[0] ?? "")).toMatchObject({ applied: 1, review_digest: "after" });
  const again = await execute("apply", "demo", "x", "album");
  expect(JSON.parse(again.out[0] ?? "").changes).toEqual([]);
  expect(mutations).toHaveLength(2);
});
test("apply detects concurrent edits to an untouched audio cell", async () => {
  albumFixtures(true);
  const before = await execute("apply", "demo", "x", "album");
  const after = await execute("apply", "demo", "x", "album", "--confirm", JSON.parse(before.out[0] ?? "").plan);
  expect(after.code).toBe(1);
  expect(after.err.join("")).toContain("写入后音频与预检不符");
});

test("a failed conformance reports retained source and job for recovery", async () => {
  server.use(
    http.get(`${base}/exporters`, () =>
      HttpResponse.json({
        items: [
          {
            contracts: [
              {
                id: "demo",
                slots: [
                  {
                    outputs: [{ key: "click", role: "main", product_id: "audio", spec: { type: "SFX", loop: false } }],
                  },
                ],
              },
            ],
          },
        ],
      }),
    ),
    http.post(`${base}/items:import`, () => HttpResponse.json({ id: "raw-retained" })),
    http.post(`${base}/jobs`, () => HttpResponse.json({ id: "job-failed" })),
    http.get(`${base}/jobs/job-failed`, () =>
      HttpResponse.json({ id: "job-failed", state: "FAILED", failure: { code: "BAD_WAVE" } }),
    ),
  );
  const t = io({ binaries: { "one.wav": new Uint8Array([1, 2]) } });
  expect(await run(["audio", "import", "demo", "toy", "click", "one.wav", "--origin", "self", "--json"], t.value)).toBe(
    1,
  );
  expect(t.err.join("")).toContain("raw-retained");
  expect(t.err.join("")).toContain("job-failed");
  expect(t.out).toEqual([]);
});

test("an unsupported preset is rejected during dry-run, with no submission or workspace change", async () => {
  server.use(
    http.post(`${base}/jobs`, () =>
      HttpResponse.json({ title: "Unknown preset", status: 422, code: "INVALID_INPUT" }, { status: 422 }),
    ),
  );
  const t = await execute("batch", "demo", "toy", "--entry", "click=unknown", "--dry-run");
  expect(t.code).toBe(1);
  expect(t.out).toEqual([]);
});
