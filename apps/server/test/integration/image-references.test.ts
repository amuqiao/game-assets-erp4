// Attached inputs and the reference channel on the assembled host (ADR-0042 §6), PostgreSQL + MinIO, worker in this
// process, the fake image provider: a production referencing a style-like item binds and locks the item's `propagate`
// sources as inputs (`look.refs`), grants their digests in its basis, reads them with `readInput("look.refs", i)` and
// sends them to `images.generate`; a batch grants all its entries' at once; a model that takes no references refuses
// at the root's admission; propagated non-PNG items are inputs only. Specified references (a `reference` source role bound directly, here `pic.derived`) are
// granted too, ahead of the propagated ones.
import { exampleGame } from "@erp4/game-example/module";
import { defineErrors, defineGame, defineJob, defineProduct, type InputItem, itemRef, z } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import { waitUntil } from "@erp4/testkit/jobs";
import { afterAll, beforeAll, expect, test } from "vitest";
import { HOST, type HostHarness, openHostHarness } from "./host-harness.ts";

const GAME = "styles";

const pic = defineProduct({
  id: "pic",
  title: "图",
  attributes: [{ name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true }],
  title_attribute: "name",
  media: { content: ["image/png"] },
  sources: [
    { role: "derived", title: "派生自", product: "pic", required: false, many: { min: 1, max: 2 }, reference: true },
  ],
});

const look = defineProduct({
  id: "look",
  title: "画风",
  attributes: [{ name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true }],
  title_attribute: "name",
  media: { content: ["application/json"] },
  sources: [
    {
      role: "refs",
      title: "参考图",
      product: "pic",
      required: true,
      many: { min: 1, max: 4 },
      required_on_restore: true,
      propagate: true,
    },
  ],
});

/** Propagates text items: the reference channel sends PNG only, so they are inputs but never references. */
const memo = defineProduct({
  id: "memo",
  title: "便条",
  attributes: [{ name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true }],
  title_attribute: "name",
  media: { content: ["text/plain"] },
});

const board = defineProduct({
  id: "board",
  title: "便条板",
  attributes: [{ name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true }],
  title_attribute: "name",
  media: { content: ["application/json"] },
  sources: [
    { role: "memos", title: "便条", product: "memo", required: true, many: { min: 1, max: 2 }, propagate: true },
  ],
});

const paint = defineJob({
  type: "styles.paint",
  title: "照画风画",
  description: "读画风的参考图，带着它们买一张图",
  kind: "PRODUCTION",
  product: "pic",
  max_items: 1,
  execution: "ORCHESTRATED",
  child_types: ["images.generate"],
  inputs: ["derived"],
  params: z.strictObject({
    name: z.string().meta({ title: "名称" }),
    derived: z.array(itemRef("pic")).min(1).max(2).optional().meta({ title: "派生自" }),
    look: itemRef("look").optional().meta({ title: "画风" }),
    board: itemRef("board").optional().meta({ title: "便条板" }),
  }),
  async run(ctx, params) {
    const refs: InputItem[] = [];
    for (let i = 0; i < (params.derived?.length ?? 0); i += 1) refs.push(await ctx.readInput("derived", i));
    for (let i = 0; ; i += 1) {
      const ref = await ctx.readOptionalInput("look.refs", i);
      if (ref === null) break;
      refs.push(ref);
    }
    await ctx.submitChild(
      "img",
      "images.generate",
      {
        prompt: `plain:${params.name}`,
        size: "1024x1024",
        quality: "low",
        ...(refs.length === 0 ? {} : { references: refs.map((r) => ({ sha256: r.sha256 })) }),
      },
      { required: false },
    );
    const child = (await ctx.awaitChildren(["img"])).children.img;
    if (child?.state !== "SUCCEEDED") return ctx.fail("STYLES_IMAGE_FAILED", child?.state);
    const evidence = await ctx.readEvidence((child.result as { evidence_id: string }).evidence_id);
    return {
      items: [{ attributes: { name: params.name }, content: { bytes: evidence.content, media_type: "image/png" } }],
    };
  },
  errors: ["STYLES_IMAGE_FAILED"],
});

const Entry = z.strictObject({
  name: z.string().meta({ title: "名称" }),
  look: itemRef("look").optional().meta({ title: "画风" }),
});

const paintMany = defineJob({
  type: "styles.paint_many",
  title: "照画风画一批",
  description: "每个条目照一种画风画",
  kind: "BATCH",
  entry_type: "styles.paint",
  select: "ALL",
  params: z.strictObject({ entries: z.array(Entry).min(1).max(5).meta({ title: "各条" }) }),
  plan: (params) => params.entries,
});

const stylesGame = defineGame({
  id: GAME,
  title: "画风",
  products: [pic, look, memo, board],
  jobs: [paint, paintMany],
  errors: defineErrors([{ code: "STYLES_IMAGE_FAILED", status: null, title: "画风：生图失败", retryable: false }]),
});

let harness: HostHarness;

beforeAll(async () => {
  harness = await openHostHarness({ games: [exampleGame, stylesGame] });
});

afterAll(async () => {
  await harness?.close();
});

// biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely; their shapes are the OpenAPI's.
type Json = Record<string, any>;

async function call(method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: unknown, headers = {}) {
  const response = await harness.app.inject({
    method,
    url: `/api/games/${GAME}${url}`,
    headers: { ...HOST, ...(method === "GET" ? {} : { "x-client": "CLI" }), ...headers },
    ...(payload === undefined ? {} : { payload: payload as Json }),
  });
  return { status: response.statusCode, headers: response.headers, body: response.json() as Json };
}

/** I11 with a metadata field and one content file. */
async function importItem(metadata: Json, bytes: Uint8Array, mediaType: string): Promise<string> {
  const boundary = "----styles";
  const payload = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="metadata"\r\n\r\n${JSON.stringify(metadata)}\r\n`,
    ),
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="content"; filename="c"\r\nContent-Type: ${mediaType}\r\n\r\n`,
    ),
    Buffer.from(bytes),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const response = await harness.app.inject({
    method: "POST",
    url: `/api/games/${GAME}/items:import`,
    headers: { ...HOST, "x-client": "CLI", "content-type": `multipart/form-data; boundary=${boundary}` },
    payload,
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json().id;
}

const png = (shade: number) => encodePng({ width: 2, height: 2, data: new Uint8Array(12).fill(shade), channels: 3 });

async function picOf(name: string, shade: number): Promise<string> {
  return importItem(
    { product_id: "pic", attributes: { name }, sources: [], import_key: name },
    png(shade),
    "image/png",
  );
}

async function lookOf(name: string, refs: readonly string[]): Promise<string> {
  return importItem(
    {
      product_id: "look",
      attributes: { name },
      sources: refs.map((item_id, position) => ({ role: "refs", position, item_id })),
      import_key: name,
    },
    new TextEncoder().encode(JSON.stringify({ name })),
    "application/json",
  );
}

async function chooseModel(model: string) {
  const current = await call("GET", "/image-settings");
  const saved = await call(
    "PUT",
    "/image-settings",
    { provider: "FAKE", default_model: model },
    { "if-match": current.headers.etag as string },
  );
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
}

async function settled(id: string): Promise<Json> {
  let last: Json = {};
  await waitUntil(
    async () => {
      last = (await call("GET", `/jobs/${id}`)).body;
      return ["SUCCEEDED", "FAILED", "CANCELED"].includes(last.state);
    },
    30_000,
    `Job ${id} settled`,
  );
  return last;
}

const inputsOf = async (jobId: string) =>
  (
    await harness.sql.query<{ role: string; ref_id: string }>(
      "SELECT role, ref_id FROM jobs.job_inputs WHERE job_id = $1 ORDER BY role, ref_id",
      [jobId],
    )
  ).rows;

test("a production binds the style's references, grants their digests and sends them in order", async () => {
  await chooseModel("fake-flat");
  const [a, b] = [await picOf("参考甲", 10), await picOf("参考乙", 200)];
  const style = await lookOf("画风一", [b, a]);
  const accepted = await call("POST", "/jobs", { type: "styles.paint", params: { name: "照着画", look: style } });
  expect(accepted.status, JSON.stringify(accepted.body)).toBe(202);
  const job = await settled(accepted.body.id);
  expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
  expect(await inputsOf(job.id)).toEqual(
    expect.arrayContaining([
      { role: "look", ref_id: style },
      { role: "look.refs", ref_id: a },
      { role: "look.refs", ref_id: b },
    ]),
  );
  const digests = await Promise.all([b, a].map(async (id) => (await call("GET", `/items/${id}`)).body.content.sha256));
  expect(job.basis.image_references).toEqual([
    { item_id: b, sha256: digests[0] },
    { item_id: a, sha256: digests[1] },
  ]);
  const [evidence] = (
    await harness.sql.query<{ references: unknown }>(
      `SELECT e."references" FROM images.evidence e JOIN jobs.jobs j ON j.id = e.job_id WHERE j.root_job_id = $1`,
      [job.id],
    )
  ).rows;
  expect(evidence?.references).toEqual(job.basis.image_references);
});

test("specified references are granted ahead of the style's, sent first, and become the item's sources", async () => {
  await chooseModel("fake-flat");
  const [a, whole] = [await picOf("指定画风参考", 15), await picOf("整车", 120)];
  const style = await lookOf("指定参考的画风", [a]);
  const accepted = await call("POST", "/jobs", {
    type: "styles.paint",
    params: { name: "车身", derived: [whole], look: style },
  });
  expect(accepted.status, JSON.stringify(accepted.body)).toBe(202);
  const job = await settled(accepted.body.id);
  expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
  const digests = await Promise.all(
    [whole, a].map(async (id) => (await call("GET", `/items/${id}`)).body.content.sha256),
  );
  expect(job.basis.image_references).toEqual([
    { item_id: whole, sha256: digests[0] },
    { item_id: a, sha256: digests[1] },
  ]);
  const [evidence] = (
    await harness.sql.query<{ references: unknown }>(
      `SELECT e."references" FROM images.evidence e JOIN jobs.jobs j ON j.id = e.job_id WHERE j.root_job_id = $1`,
      [job.id],
    )
  ).rows;
  expect(evidence?.references).toEqual(job.basis.image_references);
  const item = (await call("GET", `/items/${job.result.items[0].item_id}`)).body;
  expect(JSON.stringify(item.sources)).toContain(whole);
});

test("a batch binds and grants every entry's references at once", async () => {
  const [a, b] = [await picOf("批参考甲", 30), await picOf("批参考乙", 60)];
  const [one, two] = [await lookOf("批画风一", [a]), await lookOf("批画风二", [b])];
  const accepted = await call("POST", "/jobs", {
    type: "styles.paint_many",
    params: { entries: [{ name: "批一", look: one }, { name: "批二", look: two }, { name: "批三" }] },
  });
  expect(accepted.status, JSON.stringify(accepted.body)).toBe(202);
  const job = await settled(accepted.body.id);
  expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
  expect((job.basis.image_references as Json[]).map((g) => g.item_id).sort()).toEqual([a, b].sort());
  expect(
    (await inputsOf(job.id))
      .filter((i) => i.role === "look.refs")
      .map((i) => i.ref_id)
      .sort(),
  ).toEqual([a, b].sort());
});

test("a model that takes no references refuses at the root's admission, validate_only too", async () => {
  const style = await lookOf("画风二", [await picOf("参考丙", 90)]);
  await chooseModel("fake-multi");
  try {
    for (const query of ["?validate_only=true", ""]) {
      const refused = await call("POST", `/jobs${query}`, {
        type: "styles.paint",
        params: { name: "不行", look: style },
      });
      expect(refused.status, query).toBe(422);
      expect(refused.body).toMatchObject({ code: "IMAGE_MODEL_UNSUPPORTED" });
    }
    // Without a style nothing is referenced: accepted.
    const plain = await call("POST", "/jobs?validate_only=true", { type: "styles.paint", params: { name: "可以" } });
    expect(plain.status).toBe(200);
  } finally {
    await chooseModel("fake-flat");
  }
});

test("propagated sources that are not PNG are locked and recorded as inputs, never granted or refused", async () => {
  await chooseModel("fake-multi");
  try {
    const note = await importItem(
      { product_id: "memo", attributes: { name: "便条甲" }, sources: [], import_key: "便条甲" },
      new TextEncoder().encode("hello"),
      "text/plain",
    );
    const memos = await importItem(
      {
        product_id: "board",
        attributes: { name: "板一" },
        sources: [{ role: "memos", position: 0, item_id: note }],
        import_key: "板一",
      },
      new TextEncoder().encode("{}"),
      "application/json",
    );
    // Not counted against the image model either: fake-multi takes no references and still accepts.
    const checked = await call("POST", "/jobs?validate_only=true", {
      type: "styles.paint",
      params: { name: "可以", board: memos },
    });
    expect(checked.status, JSON.stringify(checked.body)).toBe(200);
    const accepted = await call("POST", "/jobs", { type: "styles.paint", params: { name: "照板画", board: memos } });
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(202);
    const job = await settled(accepted.body.id);
    expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
    expect(await inputsOf(job.id)).toEqual(
      expect.arrayContaining([
        { role: "board", ref_id: memos },
        { role: "board.memos", ref_id: note },
      ]),
    );
    expect(job.basis.image_references).toBeUndefined();
  } finally {
    await chooseModel("fake-flat");
  }
});
