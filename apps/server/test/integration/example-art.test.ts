// Image production on the assembled host (PostgreSQL + MinIO, worker in this process; M4 step 3): the example's buy 2
// pick 1 (`example.art_draw`, two optional `images.generate` children), picking again from evidence (`example.art_pick`) and the batch
// of drawings (`example.arts_draw`: batch → production → images.generate, the three-level tree), plus a test game for buying in
// rounds and for a manual retry after the evidence was cleaned up. The provider is a scripted stand-in (no request
// leaves the process): a solid PNG of the asked size colored by the prompt, at a stated price, a refusal or an unknown
// outcome per prompt. Covered: IMAGE_PROVIDER_NOT_SET at root admission (validate_only too); the provider and model
// frozen at the root and inherited down the tree; cost recorded once per image on the sending attempt and totals taken
// from the root only; an optional child failing while its parent goes on; COST_UNKNOWN making every ancestor PENDING
// and the breaker stopping the batch's later entries from buying; an orchestration that stops buying after unknown
// spending; picking again from bought evidence spends nothing; evidence bound at admission; EVIDENCE_EXPIRED
// explained after the evidence was cleaned up.
import { createHash } from "node:crypto";
import { exampleGame } from "@erp4/game-example/module";
import type { HttpServer } from "@erp4/platform";
import { defineErrors, defineGame, defineJob, defineProduct, evidenceRef, z } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import { waitUntil } from "@erp4/testkit/jobs";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import type { HostOptions } from "../../host/index.ts";
import { HOST, type HostHarness, openHostHarness } from "./host-harness.ts";

type ImagesOptions = HostOptions["images"];
type Provider = NonNullable<NonNullable<ImagesOptions["providers"]>["FAKE"]>;
type Failpoint = NonNullable<ImagesOptions["failpoint"]>;

/** What the stand-in charges per image (a paid provider's confirmed cost). */
const PAID = { status: "CONFIRMED", micros: { USD: 52_000 } } as const;
type Action = "IMAGE" | "FREE" | "REJECT" | "UNKNOWN";

/** Every prompt the provider was asked for, in order. */
const sent: string[] = [];
/** Decides each request by its prompt (default: a paid image). */
let script: (prompt: string) => Action = () => "IMAGE";
/** Pause points of the send (crash windows); none by default. */
let pause: Failpoint | null = null;

const solid = (size: string, prompt: string) => {
  const [width, height] = size.split("x").map(Number) as [number, number];
  const rgb = createHash("sha256").update(prompt).digest().subarray(0, 3);
  const data = new Uint8Array(width * height * 3);
  for (let at = 0; at < data.length; at += 3) data.set(rgb, at);
  return encodePng({ width, height, data, channels: 3 });
};

const provider: Provider = {
  async generate(request) {
    sent.push(request.prompt);
    const action = script(request.prompt);
    if (action === "REJECT") return { kind: "REJECTED", status: 400 };
    if (action === "UNKNOWN") return { kind: "UNKNOWN", cause: "SERVER", status: 502 };
    return {
      kind: "RECEIVED",
      image: solid(request.size, request.prompt),
      response: new TextEncoder().encode(JSON.stringify({ model: request.model, prompt: request.prompt })),
      usage: null,
      cost: action === "FREE" ? { status: "CONFIRMED", micros: {} } : PAID,
    };
  },
};

/** A test game: buys in rounds until it gets an image (`sketch.rounds`), and a flaky pick from evidence. */
const flaky = { on: false };
const sketch = defineProduct({
  id: "sketch",
  title: "草图",
  attributes: [{ name: "title", title: "标题", type: "STRING", required: true, source: "GIVEN", key: true }],
  title_attribute: "title",
  media: { content: ["image/png"] },
});
const sketchGame = defineGame({
  id: "sketch",
  title: "草图",
  products: [sketch],
  errors: defineErrors([{ code: "SKETCH_FLAKY", status: null, title: "偶发失败", retryable: true }]),
  jobs: [
    defineJob({
      type: "sketch.rounds",
      title: "多轮买图",
      description: "一轮买一张，买到为止",
      kind: "PRODUCTION",
      execution: "ORCHESTRATED",
      child_types: ["images.generate"],
      product: "sketch",
      max_items: 1,
      paid: true,
      errors: ["SKETCH_FLAKY"],
      params: z.strictObject({ prompt: z.string().meta({ title: "提示词" }), rounds: z.int().meta({ title: "轮数" }) }),
      timeout_ms: 900_000,
      async run(ctx, params) {
        for (let round = 0; round < params.rounds; round++) {
          const key = `round${round}`;
          const prompt = `${params.prompt}#${round}`;
          await ctx.submitChild(
            key,
            "images.generate",
            { prompt, size: "1024x1024", quality: "low" },
            { required: false },
          );
          const child = (await ctx.awaitChildren([key])).children[key];
          if (child?.state === "SUCCEEDED") {
            const evidence = await ctx.readEvidence((child.result as { evidence_id: string }).evidence_id);
            return {
              items: [{ attributes: { title: prompt }, content: { bytes: evidence.content, media_type: "image/png" } }],
            };
          }
        }
        return ctx.fail("SKETCH_FLAKY", "没有买到");
      },
    }),
    defineJob({
      type: "sketch.pick",
      title: "凭证据入库",
      description: "读证据入库；flaky 时失败",
      kind: "PRODUCTION",
      execution: "LEAF",
      product: "sketch",
      max_items: 1,
      errors: ["SKETCH_FLAKY"],
      params: z.strictObject({ evidence: evidenceRef().meta({ title: "证据" }) }),
      async execute(ctx, params) {
        if (flaky.on) ctx.fail("SKETCH_FLAKY");
        const evidence = await ctx.readEvidence(params.evidence);
        return {
          items: [{ attributes: { title: "挑的" }, content: { bytes: evidence.content, media_type: "image/png" } }],
        };
      },
    }),
  ],
});

let harness: HostHarness;
let app: HttpServer;

beforeAll(async () => {
  harness = await openHostHarness({
    games: [exampleGame, sketchGame],
    images: {
      providers: { FAKE: provider },
      failpoint: (point, jobId) => pause?.(point, jobId) ?? Promise.resolve(),
    },
  });
  ({ app } = harness);
});

afterAll(async () => {
  await harness?.close();
});

beforeEach(() => {
  script = () => "IMAGE";
  pause = null;
});

// biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely; their shapes are the OpenAPI's, asserted here.
type Json = Record<string, any>;

async function call(
  method: "GET" | "POST" | "PUT",
  url: string,
  payload?: unknown,
  headers: Record<string, string> = {},
) {
  const response = await app.inject({
    method,
    url,
    headers: { ...HOST, ...(method === "GET" ? {} : { "x-client": "CLI" }), ...headers },
    ...(payload === undefined ? {} : { payload: payload as Json }),
  });
  return { status: response.statusCode, headers: response.headers, body: response.json() as Json };
}

const submit = (game: string, type: string, params: Json, query = "") =>
  call("POST", `/api/games/${game}/jobs${query}`, { type, params });

const job = async (game: string, id: string): Promise<Json> =>
  (await call("GET", `/api/games/${game}/jobs/${id}`)).body;

async function settled(game: string, id: string): Promise<Json> {
  let last: Json = {};
  await waitUntil(
    async () => {
      last = await job(game, id);
      return ["SUCCEEDED", "FAILED", "CANCELED"].includes(last.state);
    },
    30_000,
    `Job ${id} settled`,
  );
  return last;
}

async function run(game: string, type: string, params: Json): Promise<Json> {
  const accepted = await submit(game, type, params);
  expect(accepted.status, JSON.stringify(accepted.body)).toBe(202);
  return settled(game, accepted.body.id);
}

const query = async <T extends Json>(text: string, values: unknown[] = []) =>
  (await harness.sql.query(text, values)).rows as T[];

/** The tree under a root as J2 shows each node, in creation order. */
async function tree(game: string, rootId: string): Promise<Json[]> {
  const ids = await query<{ id: string }>("SELECT id FROM jobs.jobs WHERE root_job_id = $1 ORDER BY created_at, id", [
    rootId,
  ]);
  return Promise.all(ids.map((r) => job(game, r.id)));
}

const usd = (micros: number) => ({ status: "CONFIRMED", micros: { USD: micros } });

async function chooseFakeProvider(game: string) {
  const current = await call("GET", `/api/games/${game}/image-settings`);
  const saved = await call(
    "PUT",
    `/api/games/${game}/image-settings`,
    { provider: "FAKE", default_model: "fake-flat" },
    { "if-match": current.headers.etag as string },
  );
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
}

test("IMAGE_PROVIDER_NOT_SET answers 422 at root admission, validate_only included, wherever the closure buys", async () => {
  const before = await query<{ n: number }>("SELECT count(*)::int AS n FROM jobs.jobs");
  for (const [type, params] of [
    ["example.arts_draw", { titles: ["一"], prompt: "山" }],
    ["example.art_draw", { title: "一", prompt: "山" }],
  ] as const)
    for (const suffix of ["?validate_only=true", ""]) {
      const refused = await submit("example", type, params, suffix);
      expect(refused.status, `${type}${suffix}`).toBe(422);
      expect(refused.body).toMatchObject({ code: "IMAGE_PROVIDER_NOT_SET" });
    }
  // A root whose closure buys nothing is not asked for a provider.
  expect(
    await submit("example", "example.notes_write", { title: "好", lines: 1 }, "?validate_only=true"),
  ).toMatchObject({
    status: 200,
    body: { ok: true },
  });
  expect(await query<{ n: number }>("SELECT count(*)::int AS n FROM jobs.jobs")).toEqual(before);
  expect(sent).toEqual([]);
  await chooseFakeProvider("example");
  await chooseFakeProvider("sketch");
});

describe("the three-level tree", () => {
  let batch: Json;

  test("a batch of drawings: batch → example.art_draw → images.generate, each image charged once, totals from the root", async () => {
    sent.length = 0;
    batch = await run("example", "example.arts_draw", { titles: ["春", "秋"], prompt: "山" });
    expect(batch.state, JSON.stringify(batch.failure)).toBe("SUCCEEDED");
    const nodes = await tree("example", batch.id);
    const depth = (n: Json): number =>
      n.parent_job_id === null ? 0 : 1 + depth(nodes.find((p) => p.id === n.parent_job_id) as Json);
    expect(nodes.map((n) => `${depth(n)} ${n.type} ${n.call_key} ${n.state}`).sort()).toEqual([
      "0 example.arts_draw null SUCCEEDED",
      "1 example.art_draw entry:0 SUCCEEDED",
      "1 example.art_draw entry:1 SUCCEEDED",
      "2 images.generate a SUCCEEDED",
      "2 images.generate a SUCCEEDED",
      "2 images.generate b SUCCEEDED",
      "2 images.generate b SUCCEEDED",
    ]);
    expect(sent.sort()).toEqual(["山·春（候选 a）", "山·春（候选 b）", "山·秋（候选 a）", "山·秋（候选 b）"]);
    // The provider and model were frozen at the root and handed down the tree.
    for (const node of nodes) expect(node.basis.image_provider).toEqual({ provider: "FAKE", model: "fake-flat" });
    // Each image is charged once, on its own attempt; a parent's cost is its children's; the root's is the total.
    const generated = nodes.filter((n) => n.type === "images.generate");
    for (const node of generated) expect(node.cost).toEqual(usd(52_000));
    for (const node of nodes.filter((n) => n.type === "example.art_draw")) expect(node.cost).toEqual(usd(104_000));
    expect(batch.cost).toEqual(usd(208_000));
    const charged = await query<{ n: string; total: string }>(
      `SELECT count(*) AS n, sum((a.cost -> 'micros' ->> 'USD')::bigint) AS total
         FROM jobs.attempts a JOIN jobs.jobs j ON j.id = a.job_id
        WHERE j.root_job_id = $1 AND a.cost IS NOT NULL`,
      [batch.id],
    );
    expect(charged).toEqual([{ n: "4", total: "208000" }]);
    // Each entry made one picture from one of its two pieces of evidence; the batch selected both.
    expect(batch.result.selected).toHaveLength(2);
    const evidence = await query<{ job_id: string }>("SELECT job_id FROM images.evidence WHERE root_job_id = $1", [
      batch.id,
    ]);
    expect(evidence.map((e) => e.job_id).sort()).toEqual(generated.map((n) => n.id).sort());
    const pictures = await query<{ product_id: string; attributes: Json }>(
      "SELECT product_id, attributes FROM items.items WHERE id = ANY($1) ORDER BY attributes ->> 'title'",
      [batch.result.selected],
    );
    expect(pictures.map((p) => [p.product_id, p.attributes.title])).toEqual([
      ["art", "春"],
      ["art", "秋"],
    ]);
  });

  test("picking again from bought evidence spends nothing and binds the evidence as the Job's input", async () => {
    const [evidence] = await query<{ id: string }>(
      "SELECT id FROM images.evidence WHERE root_job_id = $1 ORDER BY created_at LIMIT 1",
      [batch.id],
    );
    const calls = await query<{ n: number }>("SELECT count(*)::int AS n FROM images.calls");
    sent.length = 0;
    const picked = await run("example", "example.art_pick", { title: "重选", evidence: evidence?.id });
    expect(picked.state, JSON.stringify(picked.failure)).toBe("SUCCEEDED");
    expect(picked.cost).toBeNull();
    expect(picked.inputs).toEqual([{ role: "evidence", ref_kind: "IMAGE_EVIDENCE", ref_id: evidence?.id }]);
    expect(sent).toEqual([]);
    expect(await query<{ n: number }>("SELECT count(*)::int AS n FROM images.calls")).toEqual(calls);
    // Evidence that does not exist is refused at admission, located to its parameter.
    const unknown = await submit("example", "example.art_pick", {
      title: "无",
      evidence: "0193a000-0000-7000-8000-000000000000",
    });
    expect(unknown.status).toBe(422);
    expect(unknown.body).toMatchObject({
      code: "VALIDATION_FAILED",
      errors: [{ pointer: "/params/evidence", code: "REF_NOT_FOUND" }],
    });
  });
});

test("an optional image child failing does not fail example.art_draw: the other image is the picture", async () => {
  script = (prompt) => (prompt.endsWith("（候选 a）") ? "REJECT" : "IMAGE");
  const drawn = await run("example", "example.art_draw", { title: "一半", prompt: "湖" });
  expect(drawn.state, JSON.stringify(drawn.failure)).toBe("SUCCEEDED");
  const children = (await tree("example", drawn.id)).filter((n) => n.type === "images.generate");
  expect(children.map((c) => [c.call_key, c.state, c.failure?.code ?? null]).sort()).toEqual([
    ["a", "FAILED", "IMAGE_PROVIDER_REJECTED"],
    ["b", "SUCCEEDED", null],
  ]);
  // Only the bought image is charged: a refusal costs nothing.
  expect(drawn.cost).toEqual(usd(52_000));
});

test("COST_UNKNOWN makes every ancestor PENDING; the breaker stops the batch's later entries from buying", async () => {
  // The first send to start goes out alone (its outcome unknown); every other waits until that is on the ledger, so
  // each later decision sees the breaker tripped.
  let first: string | null = null;
  pause = async (point, jobId) => {
    if (point !== "decided") return;
    if (first === null) first = jobId;
    if (first === jobId) return;
    await waitUntil(
      async () => (await query("SELECT 1 FROM images.calls WHERE state = 'UNKNOWN'")).length > 0,
      20_000,
      "the unknown outcome is recorded",
    );
  };
  script = () => "UNKNOWN";
  sent.length = 0;
  const batch = await run("example", "example.arts_draw", { titles: ["甲", "乙", "丙"], prompt: "雾" });
  expect(batch.state).toBe("FAILED");
  expect(batch.failure).toMatchObject({ code: "IMAGE_PURCHASE_HALTED", retryable: false });
  // One request went out; the five other image Jobs were refused before sending.
  expect(sent).toHaveLength(1);
  const nodes = await tree("example", batch.id);
  const generated = nodes.filter((n) => n.type === "images.generate");
  expect(generated.map((n) => n.failure?.code).sort()).toEqual([
    "COST_UNKNOWN",
    ...Array.from({ length: 5 }, () => "IMAGE_PURCHASE_HALTED"),
  ]);
  const states = await query<{ state: string; n: number }>(
    "SELECT state, count(*)::int AS n FROM images.calls WHERE root_job_id = $1 GROUP BY state ORDER BY state",
    [batch.id],
  );
  // A refused decision rolls back: only the call that went out is on the ledger.
  expect(states).toEqual([{ state: "UNKNOWN", n: 1 }]);
  // The unknown spending is PENDING on its attempt, on its example.art_draw and on the batch; the other entries spent nothing.
  const unknown = generated.find((n) => n.failure?.code === "COST_UNKNOWN") as Json;
  expect(unknown.cost).toEqual({ status: "PENDING", micros: {} });
  const owner = nodes.find((n) => n.id === unknown.parent_job_id) as Json;
  expect(owner.cost).toEqual({ status: "PENDING", micros: {} });
  expect(owner.failure).toMatchObject({ code: "IMAGE_PURCHASE_HALTED" });
  for (const entry of nodes.filter((n) => n.type === "example.art_draw" && n.id !== owner.id))
    expect(entry.cost).toBeNull();
  expect(batch.cost).toEqual({ status: "PENDING", micros: {} });
});

test("an orchestration stops buying after a paid child's spending turned unknown: the next round is never submitted", async () => {
  script = () => "UNKNOWN";
  sent.length = 0;
  const done = await run("sketch", "sketch.rounds", { prompt: "停", rounds: 3 });
  expect(done.state).toBe("FAILED");
  expect(done.failure).toMatchObject({ code: "IMAGE_PURCHASE_HALTED", retryable: false });
  expect(done.failure.detail).toContain("round0 以 COST_UNKNOWN 结束");
  expect((await tree("sketch", done.id)).map((n) => [n.type, n.call_key])).toEqual([
    ["sketch.rounds", null],
    ["images.generate", "round0"],
  ]);
  expect(sent).toEqual(["停#0"]);
  expect(done.cost).toEqual({ status: "PENDING", micros: {} });
});

test("evidence cleaned up after a failure: the manual retry fails with EVIDENCE_EXPIRED, explained", async () => {
  script = () => "FREE";
  const bought = await run("sketch", "sketch.rounds", { prompt: "留", rounds: 1 });
  expect(bought.state, JSON.stringify(bought.failure)).toBe("SUCCEEDED");
  const [evidence] = await query<{ id: string; object_key: string }>(
    "SELECT id, object_key FROM images.evidence WHERE root_job_id = $1",
    [bought.id],
  );
  if (evidence === undefined) throw new Error("no evidence");
  flaky.on = true;
  const failed = await run("sketch", "sketch.pick", { evidence: evidence.id });
  expect(failed.failure).toMatchObject({ code: "SKETCH_FLAKY", retryable: true });
  expect(failed.inputs).toEqual([{ role: "evidence", ref_kind: "IMAGE_EVIDENCE", ref_id: evidence.id }]);
  // Seven days later the cleanup removes it (no unfinished Job holds it, its root ended): objects, then the row.
  await harness.storage.delete(evidence.object_key);
  await harness.storage.delete(`${evidence.object_key}.response.json`);
  await query("DELETE FROM images.evidence WHERE id = $1", [evidence.id]);
  flaky.on = false;
  const retried = await call("POST", `/api/games/sketch/jobs/${failed.id}:retry`, {});
  expect(retried.status, JSON.stringify(retried.body)).toBe(202);
  const done = await settled("sketch", failed.id);
  expect(done.state).toBe("FAILED");
  expect(done.attempt).toBe(2);
  expect(done.failure).toMatchObject({
    code: "EVIDENCE_EXPIRED",
    title: "证据已过期清理",
    hint: "证据已过期，请重新生成",
    retryable: false,
  });
});
