// audio.generate on a real engine in this process (ADR-0042 §7, ADR-0019 by analogy): the provider check at admission and
// the two frozen pairs, the model checks (duration, prompt), a free and a paid purchase (evidence, RECORDED, the cost
// charged once), refusal and retry, a response without audio, unknown outcomes, the deadline gate, the breaker
// (in-flight siblings up to the queue limit, then halted; a sibling another process sent), the cost of a manual retry,
// the evidence reads and the settings, the cleanup and its exclusion with admission, pins, and stopping (new sends
// deferred, in-flight ones awaited). Crash windows are in crash.test.ts.
import { randomUUID } from "node:crypto";
import type { JobView } from "@erp4/jobs";
import { AppError, blobKey, runInContext, sha256Hex } from "@erp4/platform";
import { createTestDatabase, type TestDatabase } from "@erp4/testkit";
import {
  applyJobsSchema,
  asClient,
  readJob,
  submit,
  testStorageOptions,
  waitForJob,
  waitUntil,
} from "@erp4/testkit/jobs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { fakeAudio } from "../../infrastructure/fake-provider.ts";
import { GENERATE_TIMEOUT_MS } from "../../interface/jobs.ts";
import { type AudioHarness, createAudioHarness, PAID, PROVIDER_LOG } from "./harness.ts";

let testDb: TestDatabase;
let h: AudioHarness;
let sql: pg.Pool;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await applyJobsSchema(testDb.url);
  h = createAudioHarness({ databaseUrl: testDb.url, storage: testStorageOptions() });
  await h.storage.ensureBucket();
  await h.engine.launchWorker();
  sql = new pg.Pool({ connectionString: testDb.url, max: 4 });
});

afterAll(async () => {
  await sql?.end();
  await h?.close();
  await testDb?.drop();
});

const SFX = { type: "SFX", duration_ms: 500 } as const;
const wait = (id: string, until: Parameters<typeof waitForJob>[3]) => waitForJob(h.engine, h.database, id, until);
const root = async (prompt: string, over: Record<string, unknown> = {}) =>
  (await submit(h.engine, h.database, "audio.generate", { prompt, ...SFX, ...over }, { source: "DEV" })).job.id;
const buy = async (prompts: string[], sequential: boolean) =>
  (await submit(h.engine, h.database, "fixture.buy", { prompts, sequential })).job.id;
const providerCalls = async (prompt: string) =>
  (await h.probe.events(PROVIDER_LOG)).filter((e) => e.kind === `provider:${prompt}`).length;
const attempts = (id: string) => h.database.transaction((tx) => h.engine.readAttempts(tx, id));
const call = async (jobId: string) =>
  (await sql.query("SELECT * FROM audio.calls WHERE job_id = $1", [jobId])).rows[0] as
    | {
        state: string;
        sha256: string | null;
        sent_by_attempt: number | null;
        cost: unknown;
        audio_key: string | null;
        audio_media_type: string | null;
        provider: string;
        model: string;
      }
    | undefined;
const children = async (rootId: string) =>
  (
    await sql.query<{ id: string }>("SELECT id FROM jobs.jobs WHERE parent_job_id = $1 ORDER BY call_key", [rootId])
  ).rows.map((r) => r.id);
const failure = (job: JobView) => job.failure?.code;

type Pair = { provider: "FAKE" | "GEMINI"; default_model: string };
const FAKE_PAIR: Pair = { provider: "FAKE", default_model: "fake-audio" };
const CLIP_PAIR: Pair = { provider: "GEMINI", default_model: "lyria-3-clip-preview" };

const EMPTY: { provider: null; default_model: null } = { provider: null, default_model: null };

async function setProviders(
  sfx: Pair | typeof EMPTY,
  music: Pair | typeof EMPTY,
  voice: Pair | typeof EMPTY = FAKE_PAIR,
) {
  return asClient(() =>
    h.database.transaction(async (tx) => {
      const current = await h.parts.useCases.readSettings(tx, "example");
      return h.parts.useCases.updateSettings(tx, "example", current.etag, { sfx, music, voice });
    }),
  );
}

async function refused(work: () => Promise<unknown>): Promise<string> {
  try {
    await work();
  } catch (error) {
    if (error instanceof AppError) return error.code;
    throw error;
  }
  throw new Error("expected a refusal");
}

describe("admission (ADR-0042 §7)", () => {
  test("a root whose call closure reaches audio.generate needs the game's audio setting, validate_only too", async () => {
    expect(await refused(() => root("x"))).toBe("AUDIO_PROVIDER_NOT_SET");
    expect(await refused(() => buy(["x"], true))).toBe("AUDIO_PROVIDER_NOT_SET");
    expect(
      await refused(() =>
        runInContext({ request_id: "r", source: "CLI" }, () =>
          h.database.transaction((tx) =>
            h.engine.validate(tx, {
              game_id: "example",
              type: "fixture.buy",
              params: { prompts: ["x"], sequential: true },
              source: "CLI",
              request_id: "r",
            }),
          ),
        ),
      ),
    ).toBe("AUDIO_PROVIDER_NOT_SET");
    // A root that never reaches it is not checked.
    expect((await submit(h.engine, h.database, "fixture.hold", { gate: "never-mind" })).job.state).toBe("QUEUED");
    await h.probe.openGate("never-mind");
  });

  test("settings: unknown models are refused; the three pairs are saved together with a new revision and audited", async () => {
    expect(await refused(() => setProviders(FAKE_PAIR, { provider: "FAKE", default_model: "lyria-3.5" }))).toBe(
      "AUDIO_MODEL_UNKNOWN",
    );
    // The default model of a pair must serve its type (the speech model does not serve music).
    expect(
      await refused(() => setProviders(FAKE_PAIR, { provider: "GEMINI", default_model: "gemini-3.8-flash-tts" })),
    ).toBe("AUDIO_MODEL_UNSUPPORTED");
    const saved = await setProviders(FAKE_PAIR, FAKE_PAIR);
    expect(saved.view).toMatchObject({ sfx: FAKE_PAIR, music: FAKE_PAIR, voice: FAKE_PAIR, revision: 1 });
    expect(saved.view.models.map((m) => m.id)).toContain("gemini-3.8-flash-tts");
    // The Gemini stand-in counts as a configured account here; the fake needs none.
    expect(saved.view.providers.map((p) => [p.id, p.configured])).toEqual([
      ["GEMINI", true],
      ["FAKE", true],
    ]);
    const stale = await refused(() =>
      asClient(() =>
        h.database.transaction((tx) =>
          h.parts.useCases.updateSettings(tx, "example", '"stale"', {
            sfx: FAKE_PAIR,
            music: FAKE_PAIR,
            voice: FAKE_PAIR,
          }),
        ),
      ),
    );
    expect(stale).toBe("PRECONDITION_FAILED");
  });

  test("the three pairs are frozen into the root's basis and inherited by the child", async () => {
    const id = await buy(["plain:frozen"], true);
    const parent = await wait(id, "SUCCEEDED");
    const pair = { provider: "FAKE", model: "fake-audio" };
    const frozen = { sfx: pair, music: pair, voice: pair };
    expect(parent.basis).toMatchObject({ audio_provider: frozen });
    const [child] = await children(id);
    expect((await readJob(h.engine, h.database, child as string)).basis).toMatchObject({ audio_provider: frozen });
  });

  test("each type runs on its own pair; a duration or a prompt beyond the frozen model is refused, nothing bought", async () => {
    await setProviders(FAKE_PAIR, CLIP_PAIR);
    try {
      const sfx = await wait(await root("plain:sfx-pair"), "SUCCEEDED");
      const music = await wait(await root("plain:music-pair", { type: "MUSIC", duration_ms: 20_000 }), "SUCCEEDED");
      expect([(await call(sfx.id))?.model, (await call(music.id))?.model]).toEqual([
        "fake-audio",
        "lyria-3-clip-preview",
      ]);
      expect([(await call(sfx.id))?.provider, (await call(music.id))?.provider]).toEqual(["FAKE", "GEMINI"]);

      expect(await refused(() => root("plain:too-long", { type: "MUSIC", duration_ms: 45_000 }))).toBe(
        "AUDIO_MODEL_UNSUPPORTED",
      );
      expect(await refused(() => root("p".repeat(2500), { type: "MUSIC", duration_ms: 10_000 }))).toBe(
        "AUDIO_PROMPT_TOO_LONG",
      );
      // The same request as an effect runs on the fake, which has no such limit.
      expect(await refused(() => root("p".repeat(2500), { type: "SFX" })).catch(() => "none")).toBe("none");
      expect(await providerCalls("plain:too-long")).toBe(0);
    } finally {
      await setProviders(FAKE_PAIR, FAKE_PAIR);
    }
  });
});

describe("buying", () => {
  test("a free clip: evidence with the deterministic WAV, RECORDED, no cost on the Job", async () => {
    const id = await root("plain:ping");
    const job = await wait(id, "SUCCEEDED");
    const evidenceId = (job.result as { evidence_id: string }).evidence_id;
    expect(job.result).toEqual({ evidence_id: evidenceId, model: "fake-audio" });
    expect(await call(id)).toMatchObject({ state: "RECORDED", sent_by_attempt: 1, audio_media_type: "audio/wav" });
    expect(job.cost).toBeNull();
    const content = await h.parts.service.readEvidence("example", evidenceId);
    expect(content.media_type).toBe("audio/wav");
    expect(
      Buffer.from(content.content).equals(
        Buffer.from(fakeAudio({ model: "fake-audio", type: "SFX", prompt: "plain:ping", duration_ms: 500 })),
      ),
    ).toBe(true);
    const page = await h.database.transaction((tx) =>
      h.parts.useCases.listEvidence(tx, "example", { job_id: [id], page: 1, page_size: 50 }),
    );
    expect(page.items.map((e) => [e.id, e.media_type])).toEqual([[evidenceId, "audio/wav"]]);
    expect(await providerCalls("plain:ping")).toBe(1);
  });

  test("a paid clip is charged once, to the sending attempt", async () => {
    const id = await root("paid:gong");
    const job = await wait(id, "SUCCEEDED");
    expect(job.cost).toEqual(PAID);
    expect((await attempts(id)).map((a) => a.cost)).toEqual([PAID]);
  });

  test("a refusal spends nothing; a manual retry sends again from REJECTED", async () => {
    const id = await root("reject-once:fox");
    const failed = await wait(id, "FAILED");
    expect(failure(failed)).toBe("AUDIO_PROVIDER_REJECTED");
    expect(await call(id)).toMatchObject({ state: "REJECTED", sha256: null });
    await asClient(() => h.engine.retry(id));
    const job = await wait(id, "SUCCEEDED");
    expect(await providerCalls("reject-once:fox")).toBe(2);
    expect(await call(id)).toMatchObject({ state: "RECORDED", sent_by_attempt: 2 });
    expect(job.cost).toBeNull();
  });

  test("a response without audio → AUDIO_NO_OUTPUT, its cost recorded and no evidence; it cannot be retried", async () => {
    const id = await root("no-audio:silent");
    const job = await wait(id, "FAILED");
    expect(failure(job)).toBe("AUDIO_NO_OUTPUT");
    expect(job.failure?.retryable).toBe(false);
    expect(job.cost).toEqual(PAID);
    expect(await call(id)).toMatchObject({ state: "SENDING", audio_key: null, audio_media_type: null });
    expect((await call(id))?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect((await sql.query("SELECT 1 FROM audio.evidence WHERE job_id = $1", [id])).rowCount).toBe(0);
    // Not retryable: a retry would buy again.
    expect(await refused(() => asClient(() => h.engine.retry(id)))).toBe("JOB_NOT_RETRYABLE");
    expect(await providerCalls("no-audio:silent")).toBe(1);
  });

  test("an unknown outcome → UNKNOWN, COST_UNKNOWN, the attempt's cost PENDING", async () => {
    const id = await root("unknown:owl");
    const job = await wait(id, "FAILED");
    expect(failure(job)).toBe("COST_UNKNOWN");
    expect(await call(id)).toMatchObject({ state: "UNKNOWN", sha256: null });
    expect((await attempts(id))[0]?.cost?.status).toBe("PENDING");
  });
});

describe("types, model override, references, audio.custom (ADR-0042 §6, §7)", () => {
  const FAKE_BYTES = new TextEncoder().encode("a png, pretending");
  const digest = sha256Hex(FAKE_BYTES);
  const withRefs = (prompt: string, granted: boolean, references = [{ sha256: digest }]) =>
    submit(h.engine, h.database, "fixture.refs", {
      prompt,
      granted: granted ? [{ item_id: "item-1", sha256: digest }] : [],
      references,
    });

  test("a request of a type whose pair is empty is refused with AUDIO_PROVIDER_NOT_SET; the other types are not", async () => {
    await setProviders(FAKE_PAIR, FAKE_PAIR, EMPTY);
    try {
      expect(await refused(() => root("plain:voice", { type: "VOICE", duration_ms: undefined }))).toBe(
        "AUDIO_PROVIDER_NOT_SET",
      );
      expect((await wait(await root("plain:music-still"), "SUCCEEDED")).state).toBe("SUCCEEDED");
      // The root freezes the empty pair as empty (it does not know its children's type).
      const id = await buy(["plain:frozen-empty"], true);
      expect((await wait(id, "SUCCEEDED")).basis).toMatchObject({ audio_provider: { voice: null } });
    } finally {
      await setProviders(FAKE_PAIR, FAKE_PAIR);
    }
  });

  test("`model?` overrides the default within the type's frozen provider only; capabilities are checked on it", async () => {
    await setProviders(FAKE_PAIR, CLIP_PAIR);
    try {
      const other = await wait(
        await root("plain:override", { type: "MUSIC", duration_ms: 20_000, model: "lyria-3.5" }),
        "SUCCEEDED",
      );
      expect((await call(other.id))?.model).toBe("lyria-3.5");
      // A model of another provider than the type's frozen one is refused; the speech model does not serve music.
      expect(await refused(() => root("plain:foreign", { type: "MUSIC", model: "fake-audio" }))).toBe(
        "AUDIO_MODEL_UNSUPPORTED",
      );
      expect(await refused(() => root("plain:tts", { type: "MUSIC", model: "gemini-3.8-flash-tts" }))).toBe(
        "AUDIO_MODEL_UNSUPPORTED",
      );
      // Parameters the model does not take are refused, never dropped.
      expect(await refused(() => root("plain:style", { type: "MUSIC", style: "calm" }))).toBe(
        "AUDIO_MODEL_UNSUPPORTED",
      );
      expect(await providerCalls("plain:foreign")).toBe(0);
    } finally {
      await setProviders(FAKE_PAIR, FAKE_PAIR);
    }
  });

  test("the model's own text comes back in the result and survives a rerun's delivery", async () => {
    const job = await wait(await root("plain:lyrics", { type: "MUSIC", lyrics: "[Verse]\nla la" }), "SUCCEEDED");
    expect(job.result).toMatchObject({ model: "fake-audio", text: "[Verse]\nla la" });
  });

  test("image references must be granted by the root: none granted → IMAGE_REFERENCE_NOT_GRANTED, nothing bought", async () => {
    // The child is refused when the parent submits it: the parent ends with the code, no child Job exists.
    const asked = await wait((await withRefs("plain:no-grant", false)).job.id, "FAILED");
    expect(failure(asked)).toBe("IMAGE_REFERENCE_NOT_GRANTED");
    expect(await children(asked.id)).toEqual([]);
    expect(await providerCalls("plain:no-grant")).toBe(0);
  });

  test("a granted reference whose original is gone fails before anything is paid; present, it reaches the provider", async () => {
    const gone = await wait((await withRefs("plain:gone", true)).job.id, "FAILED");
    const [child] = await children(gone.id);
    expect(failure(await readJob(h.engine, h.database, child as string))).toBe("IMAGE_REFERENCE_MISSING");
    expect(await providerCalls("plain:gone")).toBe(0);
    // The ledger row was opened but never marked sent: nothing was paid.
    expect(await call(child as string)).toMatchObject({ state: "OPENED", cost: null, sha256: null });

    await h.storage.put(blobKey(digest), FAKE_BYTES, "image/png");
    const ok = await wait((await withRefs("plain:present", true)).job.id, "SUCCEEDED");
    const evidenceId = (ok.result as { evidence_id: string }).evidence_id;
    const document = await h.storage.readBytes(`evidence/example/${evidenceId}.response.json`);
    expect(JSON.parse(new TextDecoder().decode(document as Uint8Array))).toMatchObject({ references: [digest] });
  });

  test("audio.custom buys 1–4 clips as evidence under its own root, nothing else", async () => {
    const created = await submit(h.engine, h.database, "audio.custom", {
      type: "SFX",
      prompt: "plain:custom",
      duration_ms: 500,
      count: 2,
    });
    const done = await wait(created.job.id, "SUCCEEDED");
    expect(done.basis.flow).toMatchObject([{ kind: "CHILD", child_types: ["audio.generate"], paid: true }]);
    const clips = (done.result as { clips: { evidence_id: string; model: string }[] }).clips;
    expect(clips).toHaveLength(2);
    expect(new Set(clips.map((c) => c.evidence_id)).size).toBe(2);
    const page = await h.database.transaction((tx) =>
      h.parts.useCases.listEvidence(tx, "example", { root_job_id: done.id, page: 1, page_size: 50 }),
    );
    expect(page.items).toHaveLength(2);
    // The request has no references to give (the schema is strict).
    expect(
      await refused(() =>
        submit(h.engine, h.database, "audio.custom", {
          type: "SFX",
          prompt: "x",
          image_references: [{ sha256: digest }],
        }),
      ),
    ).toBe("VALIDATION_FAILED");
  });
});

describe("the deadline gate", () => {
  test("too little time left for one whole send: JOB_TIMEOUT, nothing sent, no ledger row", async () => {
    await h.probe.openGate(`arm:decided:${h.bootId}`);
    const id = await root("plain:late");
    await waitUntil(async () => (await h.probe.count(id, "at:decided")) === 1, 15_000, "paused before step 1");
    await sql.query("DELETE FROM fixture.gates WHERE name = $1", [`arm:decided:${h.bootId}`]);
    // 200 s left: less than the provider timeout (180 s) plus the object budget (30 s).
    h.clock.advance(GENERATE_TIMEOUT_MS - 200_000);
    await h.probe.openGate(`go:decided:${id}`);
    const job = await wait(id, "FAILED");
    expect(failure(job)).toBe("JOB_TIMEOUT");
    expect(job.failure?.retryable).toBe(true);
    expect(await call(id)).toBeUndefined();
    expect(await providerCalls("plain:late")).toBe(0);
  });
});

describe("the breaker (ADR-0019 §4)", () => {
  test("siblings in flight here send up to the queue limit; after an unknown outcome the rest are halted", async () => {
    const prompts = Array.from({ length: 6 }, (_, i) => `hold:root-${i}`);
    const id = await buy(prompts, false);
    // Four sends at once (globalConcurrency 4), all of this process: none halts another.
    await waitUntil(
      async () => (await Promise.all(prompts.map(providerCalls))).reduce((a, b) => a + b, 0) === 4,
      20_000,
      "four sends in flight",
    );
    const started: string[] = [];
    for (const p of prompts) if ((await providerCalls(p)) === 1) started.push(p);
    expect(started).toHaveLength(4);
    const [first, ...others] = started as [string, ...string[]];
    await h.probe.openGate(`unknown:${first}`);
    await waitUntil(
      async () =>
        (await sql.query("SELECT 1 FROM audio.calls WHERE root_job_id = $1 AND state = 'UNKNOWN'", [id])).rowCount ===
        1,
      15_000,
      "the first send is unknown",
    );
    for (const p of others) await h.probe.openGate(`release:${p}`);
    const parent = await wait(id, "SUCCEEDED");
    const outcomes = (parent.result as { outcomes: string[] }).outcomes;
    // The two that never got a slot are refused before sending: the loss stays within the queue limit.
    expect(outcomes.filter((o) => o === "FAILED:AUDIO_PURCHASE_HALTED")).toHaveLength(2);
    expect(outcomes.filter((o) => o === "FAILED:COST_UNKNOWN")).toHaveLength(1);
    expect(outcomes.filter((o) => o === "ok")).toHaveLength(3);
    expect((await Promise.all(prompts.map(providerCalls))).reduce((a, b) => a + b, 0)).toBe(4);
  });

  test("a sibling another process is sending without a receipt halts the root (another boot id)", async () => {
    await h.probe.openGate(`arm:decided:${h.bootId}`);
    const id = await buy(["plain:halted"], true);
    await waitUntil(async () => (await children(id)).length === 1, 15_000, "child submitted");
    const [child] = (await children(id)) as [string];
    await waitUntil(async () => (await h.probe.count(child, "at:decided")) === 1, 15_000, "child paused");
    await sql.query("DELETE FROM fixture.gates WHERE name = $1", [`arm:decided:${h.bootId}`]);
    await sql.query(
      `INSERT INTO audio.calls (job_id, seq, game_id, root_job_id, state, provider, model, sent_by_attempt,
         sender_boot_id, created_at, updated_at)
       VALUES ($1, 0, 'example', $2, 'SENDING', 'FAKE', 'fake-audio', 1, $3, now(), now())`,
      [randomUUID(), id, randomUUID()],
    );
    await h.probe.openGate(`go:decided:${child}`);
    const parent = await wait(id, "SUCCEEDED");
    expect((parent.result as { outcomes: string[] }).outcomes).toEqual(["FAILED:AUDIO_PURCHASE_HALTED"]);
    expect(await providerCalls("plain:halted")).toBe(0);
  });

  test("a bought clip without audio counts as spent: it does not halt its root's next purchase", async () => {
    const id = await buy(["no-audio:first", "paid:second"], true);
    const outcomes = ((await wait(id, "SUCCEEDED")).result as { outcomes: string[] }).outcomes;
    expect(outcomes).toEqual(["FAILED:AUDIO_NO_OUTPUT", "ok"]);
  });
});

describe("the cost is recorded once", () => {
  test("a manual retry after the clip was received delivers it again without buying or charging", async () => {
    await h.probe.openGate(`arm:evidence-created:${h.bootId}`);
    const id = await root("paid:retry");
    await waitUntil(async () => (await h.probe.count(id, "at:evidence-created")) === 1, 15_000, "evidence created");
    await sql.query("DELETE FROM fixture.gates WHERE name = $1", [`arm:evidence-created:${h.bootId}`]);
    // The success transaction finds the attempt past its deadline: JOB_TIMEOUT (retryable), the call stays RECEIVED.
    h.clock.advance(GENERATE_TIMEOUT_MS + 1_000);
    await h.probe.openGate(`go:evidence-created:${id}`);
    expect(failure(await wait(id, "FAILED"))).toBe("JOB_TIMEOUT");
    expect(await call(id)).toMatchObject({ state: "RECEIVED" });
    await asClient(() => h.engine.retry(id));
    const job = await wait(id, "SUCCEEDED");
    expect(await providerCalls("paid:retry")).toBe(1);
    expect((await attempts(id)).map((a) => a.cost)).toEqual([PAID, null]);
    expect(job.cost).toEqual(PAID);
    expect(await call(id)).toMatchObject({ state: "RECORDED", sent_by_attempt: 1 });
  });
});

describe("cleanup (ADR-0018 §4)", () => {
  test("expired evidence of ended roots goes with its objects; held evidence stays; ended ledger rows go", async () => {
    const kept = await root("plain:kept");
    const gone = await root("plain:gone");
    const unknown = await root("unknown:cleanup");
    const keptEvidence = ((await wait(kept, "SUCCEEDED")).result as { evidence_id: string }).evidence_id;
    const goneEvidence = ((await wait(gone, "SUCCEEDED")).result as { evidence_id: string }).evidence_id;
    await wait(unknown, "FAILED");
    // An unfinished Job binds `kept` as its input.
    const holder = (
      await submit(
        h.engine,
        h.database,
        "fixture.hold",
        { gate: "release-holder" },
        { inputs: [{ role: "pick", ref_kind: "AUDIO_EVIDENCE", ref_id: keptEvidence }] },
      )
    ).job.id;
    h.clock.advance(8 * 24 * 60 * 60 * 1000);
    const report = await h.parts.purge("example");
    expect(report.evidence).toBeGreaterThanOrEqual(1);
    const left = (await sql.query<{ id: string }>("SELECT id FROM audio.evidence")).rows.map((r) => r.id);
    expect(left).toContain(keptEvidence);
    expect(left).not.toContain(goneEvidence);
    expect(await h.storage.readBytes(`evidence/example/${goneEvidence}`)).toBeNull();
    expect(await h.storage.readBytes(`evidence/example/${keptEvidence}`)).not.toBeNull();
    // RECORDED rows stay (the record of a purchase); the UNKNOWN row of an ended Job goes.
    expect(await call(gone)).toMatchObject({ state: "RECORDED" });
    expect(await call(unknown)).toBeUndefined();
    await h.probe.openGate("release-holder");
    await wait(holder, "SUCCEEDED");
    await h.parts.purge("example");
    expect((await sql.query("SELECT 1 FROM audio.evidence WHERE id = $1", [keptEvidence])).rowCount).toBe(0);
    await expect(h.parts.service.readEvidence("example", keptEvidence)).rejects.toMatchObject({
      code: "EVIDENCE_EXPIRED",
    });
  });

  test("a bought clip without audio: its ledger row and response object go once it expired and its Job ended", async () => {
    const id = await root("no-audio:cleanup");
    await wait(id, "FAILED");
    const row = await call(id);
    expect(row?.state).toBe("SENDING");
    const responseKey = (
      await sql.query<{ response_key: string }>("SELECT response_key FROM audio.calls WHERE job_id = $1", [id])
    ).rows[0]?.response_key as string;
    expect(await h.storage.readBytes(responseKey)).not.toBeNull();
    h.clock.advance(8 * 24 * 60 * 60 * 1000);
    await h.parts.purge("example");
    expect(await call(id)).toBeUndefined();
    expect(await h.storage.readBytes(responseKey)).toBeNull();
  });

  test("admission's FOR SHARE and the cleanup's FOR UPDATE SKIP LOCKED exclude each other", async () => {
    const id = await root("plain:locked");
    const evidenceId = ((await wait(id, "SUCCEEDED")).result as { evidence_id: string }).evidence_id;
    h.clock.advance(8 * 24 * 60 * 60 * 1000);
    // A Job admission holds the evidence (it was alive when admitted): the cleanup skips it.
    const client = await sql.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT id FROM audio.evidence WHERE id = $1 FOR SHARE", [evidenceId]);
      await h.parts.purge("example");
      expect((await sql.query("SELECT 1 FROM audio.evidence WHERE id = $1", [evidenceId])).rowCount).toBe(1);
      await client.query("COMMIT");
    } finally {
      client.release();
    }
    // The cleanup holds a piece (statement ①): admission waits, then finds it gone and binds nothing.
    const fresh = await root("plain:fresh");
    const freshEvidence = ((await wait(fresh, "SUCCEEDED")).result as { evidence_id: string }).evidence_id;
    const cleaner = await sql.connect();
    try {
      await cleaner.query("BEGIN");
      await cleaner.query("SELECT id FROM audio.evidence WHERE id = $1 FOR UPDATE SKIP LOCKED", [freshEvidence]);
      const admitting = h.database.transaction((tx) =>
        h.parts.service.lockEvidence(tx, "example", [freshEvidence, "not-a-uuid"]),
      );
      await waitUntil(
        async () =>
          (
            await sql.query<{ n: number }>(
              "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
            )
          ).rows[0]?.n === 1,
        15_000,
        "admission waits for the cleanup's lock",
      );
      await cleaner.query("DELETE FROM audio.evidence WHERE id = $1", [freshEvidence]);
      await cleaner.query("COMMIT");
      expect(await admitting).toEqual([]);
    } finally {
      cleaner.release();
    }
  });

  test("lockEvidence returns alive evidence only", async () => {
    const id = await root("plain:alive");
    const evidenceId = ((await wait(id, "SUCCEEDED")).result as { evidence_id: string }).evidence_id;
    const locked = await h.database.transaction((tx) =>
      h.parts.service.lockEvidence(tx, "example", [evidenceId, randomUUID()]),
    );
    expect(locked).toEqual([evidenceId]);
  });

  test("evidence an item's report pins never expires; the last unpin lets the next cleanup remove it", async () => {
    const id = await root("plain:pinned");
    const evidenceId = ((await wait(id, "SUCCEEDED")).result as { evidence_id: string }).evidence_id;
    const [itemA, itemB] = [randomUUID(), randomUUID()];
    const pin = (item: string, ids: string[], game = "example") =>
      h.database.transaction((tx) => h.parts.service.pinEvidence(tx, game, item, ids));
    // Unknown ids, ids of another game and non-uuids come back as missing; pinning twice is harmless.
    expect(await pin(itemA, [evidenceId, randomUUID().slice(0, 8)])).toHaveLength(1);
    expect(await pin(itemA, [evidenceId])).toEqual([]);
    expect(await pin(itemB, [evidenceId])).toEqual([]);
    expect(await pin(randomUUID(), [evidenceId], "other-game")).toEqual([evidenceId]);

    h.clock.advance(8 * 24 * 60 * 60 * 1000);
    await h.parts.purge("example");
    expect((await sql.query("SELECT 1 FROM audio.evidence WHERE id = $1", [evidenceId])).rowCount).toBe(1);
    // Pinned evidence stays alive past its expiry: listed, admitted, readable.
    const listed = await h.database.transaction((tx) =>
      h.parts.useCases.listEvidence(tx, "example", { id: [evidenceId], page: 1, page_size: 10 }),
    );
    expect(listed.items).toMatchObject([{ id: evidenceId, pinned: true }]);
    expect(await h.database.transaction((tx) => h.parts.service.lockEvidence(tx, "example", [evidenceId]))).toEqual([
      evidenceId,
    ]);
    expect((await h.parts.service.readEvidence("example", evidenceId)).id).toBe(evidenceId);

    // One item removed for good: still pinned by the other.
    await h.database.transaction((tx) => h.parts.service.unpinItems(tx, [itemA]));
    await h.parts.purge("example");
    expect((await sql.query("SELECT 1 FROM audio.evidence WHERE id = $1", [evidenceId])).rowCount).toBe(1);
    await h.database.transaction((tx) => h.parts.service.unpinItems(tx, [itemB]));
    await h.parts.purge("example");
    expect((await sql.query("SELECT 1 FROM audio.evidence WHERE id = $1", [evidenceId])).rowCount).toBe(0);
    expect(await h.storage.readBytes(`evidence/example/${evidenceId}`)).toBeNull();
  });
});

describe("evidence retention setting (user 2026-12-13)", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const evidenceOf = async (prompt: string) =>
    ((await wait(await root(prompt), "SUCCEEDED")).result as { evidence_id: string }).evidence_id;
  const exists = async (id: string) =>
    (await sql.query("SELECT 1 FROM audio.evidence WHERE id = $1", [id])).rowCount === 1;
  const listed = (parts: AudioHarness["parts"], id: string) =>
    h.database.transaction((tx) => parts.useCases.listEvidence(tx, "example", { id: [id], page: 1, page_size: 10 }));
  const download = (parts: AudioHarness["parts"], id: string) =>
    h.database.transaction((tx) => parts.useCases.evidenceToDownload(tx, "example", id));

  test("unset: the cleanup deletes nothing and reads never expire", async () => {
    const id = await evidenceOf("plain:forever");
    h.clock.advance(400 * DAY);
    const forever = h.partsWith(null);
    expect(await forever.purge("example")).toMatchObject({ evidence: 0, calls: 0 });
    expect(await exists(id)).toBe(true);
    expect((await listed(forever, id)).items).toMatchObject([{ id, expires_at: null }]);
    await expect(download(forever, id)).resolves.toMatchObject({ id });
    await expect(forever.service.readEvidence("example", id)).resolves.toMatchObject({ id });
  });

  test("N days: older unpinned evidence goes, pinned and held evidence stays, the setting applies to old rows", async () => {
    const old = await evidenceOf("plain:retention-old");
    const pinned = await evidenceOf("plain:retention-pinned");
    const held = await evidenceOf("plain:retention-held");
    await h.database.transaction((tx) => h.parts.service.pinEvidence(tx, "example", randomUUID(), [pinned]));
    const holder = (
      await submit(
        h.engine,
        h.database,
        "fixture.hold",
        { gate: "release-retention-holder" },
        { inputs: [{ role: "pick", ref_kind: "AUDIO_EVIDENCE", ref_id: held }] },
      )
    ).job.id;
    h.clock.advance(10 * DAY);
    // Written under a long setting, then the setting is shortened: the old rows follow it.
    const thirty = h.partsWith(30);
    await thirty.purge("example");
    expect(await exists(old)).toBe(true);
    const [view] = (await listed(thirty, old)).items;
    expect(new Date(view?.expires_at as string).getTime() - new Date(view?.created_at as string).getTime()).toBe(
      30 * DAY,
    );
    const seven = h.partsWith(7);
    await expect(download(seven, old)).rejects.toMatchObject({ code: "EVIDENCE_EXPIRED" });
    await expect(download(seven, pinned)).resolves.toMatchObject({ id: pinned });
    await seven.purge("example");
    expect(await exists(old)).toBe(false);
    expect(await exists(pinned)).toBe(true);
    expect(await exists(held)).toBe(true);
    await h.probe.openGate("release-retention-holder");
    await wait(holder, "SUCCEEDED");
  });
});

describe("stopping (ADR-0019 §3)", () => {
  test("new sends are deferred (retryable), the in-flight one is awaited and completes", async () => {
    const inFlight = await root("hold:stop");
    await waitUntil(async () => (await providerCalls("hold:stop")) === 1, 15_000, "send in flight");
    const stopped = h.sends.stop(180_000);
    const deferred = await root("plain:after-stop");
    const job = await wait(deferred, "FAILED");
    expect(failure(job)).toBe("AUDIO_SEND_DEFERRED");
    expect(job.failure?.retryable).toBe(true);
    // Refused inside step 1's transaction: nothing of it stays in the ledger.
    expect(await call(deferred)).toBeUndefined();
    await h.probe.openGate("release:hold:stop");
    expect(await stopped).toBe(true);
    expect((await wait(inFlight, "SUCCEEDED")).cost).toEqual(PAID);
  });
});
