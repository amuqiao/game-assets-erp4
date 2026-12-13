// images.generate on a real engine in this process (ADR-0019): the provider check at admission and the frozen basis,
// a free and a paid purchase (evidence, RECORDED, the cost charged once), refusal and retry, corrupt images, unknown
// outcomes, the deadline gate, the breaker (in-flight siblings up to the queue limit, then halted; a sibling another
// process sent), the cost of a manual retry, the evidence reads and the settings, the cleanup and its exclusion with
// admission, and stopping (new sends deferred, in-flight ones awaited). Crash windows are in crash.test.ts.
import { randomUUID } from "node:crypto";
import type { JobView } from "@erp4/jobs";
import { AppError, runInContext } from "@erp4/platform";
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
import { fakeImage } from "../../infrastructure/fake-provider.ts";
import { GENERATE_TIMEOUT_MS } from "../../interface/jobs.ts";
import { createImagesHarness, type ImagesHarness, PAID, PROVIDER_LOG } from "./harness.ts";

let testDb: TestDatabase;
let h: ImagesHarness;
let sql: pg.Pool;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await applyJobsSchema(testDb.url);
  h = createImagesHarness({ databaseUrl: testDb.url, storage: testStorageOptions() });
  await h.storage.ensureBucket();
  await h.engine.launchWorker();
  sql = new pg.Pool({ connectionString: testDb.url, max: 4 });
});

afterAll(async () => {
  await sql?.end();
  await h?.close();
  await testDb?.drop();
});

const PARAMS = { size: "1024x1024", quality: "low" } as const;
const wait = (id: string, until: Parameters<typeof waitForJob>[3]) => waitForJob(h.engine, h.database, id, until);
const root = async (prompt: string) =>
  (await submit(h.engine, h.database, "images.generate", { prompt, ...PARAMS }, { source: "DEV" })).job.id;
const buy = async (prompts: string[], sequential: boolean) =>
  (await submit(h.engine, h.database, "fixture.buy", { prompts, sequential })).job.id;
const providerCalls = async (prompt: string) =>
  (await h.probe.events(PROVIDER_LOG)).filter((e) => e.kind === `provider:${prompt}`).length;
const attempts = (id: string) => h.database.transaction((tx) => h.engine.readAttempts(tx, id));
const call = async (jobId: string) =>
  (await sql.query("SELECT * FROM images.calls WHERE job_id = $1", [jobId])).rows[0] as
    | { state: string; sha256: string | null; sent_by_attempt: number | null; cost: unknown; image_key: string | null }
    | undefined;
const children = async (rootId: string) =>
  (
    await sql.query<{ id: string }>("SELECT id FROM jobs.jobs WHERE parent_job_id = $1 ORDER BY call_key", [rootId])
  ).rows.map((r) => r.id);
const failure = (job: JobView) => job.failure?.code;

async function setProvider(provider: "FAKE" | "OPENAI", model: string) {
  return asClient(() =>
    h.database.transaction(async (tx) => {
      const current = await h.parts.useCases.readSettings(tx, "example");
      return h.parts.useCases.updateSettings(tx, "example", current.etag, { provider, default_model: model });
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

describe("admission (ADR-0019 §1)", () => {
  test("a root whose call closure reaches images.generate needs the game's provider, validate_only too", async () => {
    expect(await refused(() => root("x"))).toBe("IMAGE_PROVIDER_NOT_SET");
    expect(await refused(() => buy(["x"], true))).toBe("IMAGE_PROVIDER_NOT_SET");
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
    ).toBe("IMAGE_PROVIDER_NOT_SET");
    // A root that never reaches it is not checked.
    expect((await submit(h.engine, h.database, "fixture.hold", { gate: "never-mind" })).job.state).toBe("QUEUED");
    await h.probe.openGate("never-mind");
  });

  test("settings: OpenAI without an account and unknown models are refused; FAKE is saved with a new revision", async () => {
    expect(await refused(() => setProvider("OPENAI", "gpt-image-2.5-flare"))).toBe("IMAGE_PROVIDER_NOT_CONFIGURED");
    expect(await refused(() => setProvider("FAKE", "gpt-image-2.5-flare"))).toBe("IMAGE_MODEL_UNKNOWN");
    const saved = await setProvider("FAKE", "fake-flat");
    expect(saved.view).toMatchObject({ provider: "FAKE", default_model: "fake-flat", revision: 1 });
    expect(saved.view.providers.map((p) => [p.id, p.configured])).toEqual([
      ["OPENAI", false],
      ["FAKE", true],
    ]);
    const stale = await refused(() =>
      asClient(() =>
        h.database.transaction((tx) =>
          h.parts.useCases.updateSettings(tx, "example", '"stale"', { provider: "FAKE", default_model: "fake-flat" }),
        ),
      ),
    );
    expect(stale).toBe("PRECONDITION_FAILED");
  });

  test("the provider and model are frozen into the root's basis and inherited by the child", async () => {
    const id = await buy(["plain:frozen"], true);
    const parent = await wait(id, "SUCCEEDED");
    expect(parent.basis).toMatchObject({ image_provider: { provider: "FAKE", model: "fake-flat" } });
    const [child] = await children(id);
    const job = await readJob(h.engine, h.database, child as string);
    expect(job.basis).toMatchObject({ image_provider: { provider: "FAKE", model: "fake-flat" } });
  });
});

describe("buying", () => {
  test("the background reaches the provider: transparent gives the fake picture with a transparent background", async () => {
    const id = (
      await submit(
        h.engine,
        h.database,
        "images.generate",
        { prompt: "plain:clear", ...PARAMS, background: "transparent" },
        { source: "DEV" },
      )
    ).job.id;
    const job = await wait(id, "SUCCEEDED");
    const content = await h.parts.service.readEvidence("example", (job.result as { evidence_id: string }).evidence_id);
    expect(
      Buffer.from(content.content).equals(
        Buffer.from(
          fakeImage({ model: "fake-flat", prompt: "plain:clear", size: "1024x1024", background: "transparent" }),
        ),
      ),
    ).toBe(true);
  });

  test("a free image: evidence with the deterministic bytes, RECORDED, no cost on the Job", async () => {
    const id = await root("plain:cat");
    const job = await wait(id, "SUCCEEDED");
    const evidenceId = (job.result as { evidence_id: string }).evidence_id;
    expect(job.result).toEqual({ evidence_id: evidenceId, model: "fake-flat" });
    expect(await call(id)).toMatchObject({ state: "RECORDED", sent_by_attempt: 1 });
    expect(job.cost).toBeNull();
    const content = await h.parts.service.readEvidence("example", evidenceId);
    expect(
      Buffer.from(content.content).equals(
        Buffer.from(fakeImage({ model: "fake-flat", prompt: "plain:cat", size: "1024x1024" })),
      ),
    ).toBe(true);
    const page = await h.database.transaction((tx) =>
      h.parts.useCases.listEvidence(tx, "example", { job_id: [id], page: 1, page_size: 50 }),
    );
    expect(page.items.map((e) => e.id)).toEqual([evidenceId]);
    expect(await providerCalls("plain:cat")).toBe(1);
  });

  test("a paid image is charged once, to the sending attempt", async () => {
    const id = await root("paid:dog");
    const job = await wait(id, "SUCCEEDED");
    expect(job.cost).toEqual(PAID);
    expect((await attempts(id)).map((a) => a.cost)).toEqual([PAID]);
  });

  test("a refusal spends nothing; a manual retry sends again from REJECTED", async () => {
    const id = await root("reject-once:fox");
    const failed = await wait(id, "FAILED");
    expect(failure(failed)).toBe("IMAGE_PROVIDER_REJECTED");
    expect(await call(id)).toMatchObject({ state: "REJECTED", sha256: null });
    await asClient(() => h.engine.retry(id));
    const job = await wait(id, "SUCCEEDED");
    expect(await providerCalls("reject-once:fox")).toBe(2);
    expect(await call(id)).toMatchObject({ state: "RECORDED", sent_by_attempt: 2 });
    expect(job.cost).toBeNull();
  });

  test.each(["corrupt:a", "wrong-size:b", "no-image:c"])("%s → IMAGE_CORRUPT, its cost recorded", async (prompt) => {
    const id = await root(prompt);
    const job = await wait(id, "FAILED");
    expect(failure(job)).toBe("IMAGE_CORRUPT");
    expect(job.cost).toEqual(PAID);
    expect(await call(id)).toMatchObject({ state: "SENDING" });
    expect((await call(id))?.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  test("an unknown outcome → UNKNOWN, COST_UNKNOWN, the attempt's cost PENDING", async () => {
    const id = await root("unknown:owl");
    const job = await wait(id, "FAILED");
    expect(failure(job)).toBe("COST_UNKNOWN");
    expect(await call(id)).toMatchObject({ state: "UNKNOWN", sha256: null });
    expect((await attempts(id))[0]?.cost?.status).toBe("PENDING");
  });
});

describe("references (ADR-0042 §6)", () => {
  const refer = async (prompt: string, granted: { item_id: string; sha256: string }[], send: string[]) =>
    (
      await submit(h.engine, h.database, "fixture.refer", {
        prompt,
        granted: granted.map((g) => ({ item_id: g.item_id, sha256: g.sha256 })),
        send,
      })
    ).job.id;
  const stored = async (text: string) => {
    const bytes = new TextEncoder().encode(text);
    const ref = await h.storage.putBlob(bytes, "image/png");
    return { item_id: randomUUID(), sha256: ref.sha256, bytes };
  };

  test("granted references reach the provider in order and are recorded on the evidence", async () => {
    const [a, b] = [await stored("ref-a"), await stored("ref-b")];
    const id = await refer("plain:refs", [a, b], [b.sha256, a.sha256]);
    const job = await wait(id, "SUCCEEDED");
    const evidenceId = (job.result as { evidence_id: string }).evidence_id;
    const content = await h.parts.service.readEvidence("example", evidenceId);
    const expected = fakeImage({
      model: "fake-flat",
      prompt: "plain:refs",
      size: "1024x1024",
      references: [b, a].map((r) => ({ sha256: r.sha256, bytes: r.bytes })),
    });
    expect(Buffer.from(content.content).equals(Buffer.from(expected))).toBe(true);
    const row = await sql.query('SELECT "references" FROM images.evidence WHERE id = $1', [evidenceId]);
    expect(row.rows[0].references).toEqual([
      { item_id: b.item_id, sha256: b.sha256 },
      { item_id: a.item_id, sha256: a.sha256 },
    ]);
  });

  test("a digest the root did not grant refuses the child's admission: the root fails, nothing is bought", async () => {
    const a = await stored("ref-c");
    const id = await refer("plain:stray", [a], ["f".repeat(64)]);
    expect(failure(await wait(id, "FAILED"))).toBe("IMAGE_REFERENCE_NOT_GRANTED");
    expect(await providerCalls("plain:stray")).toBe(0);
  });

  test("a granted reference whose content is gone fails before sending: the call never left OPENED, nothing bought", async () => {
    const a = { item_id: randomUUID(), sha256: "e".repeat(64) };
    const id = await refer("plain:gone", [a], [a.sha256]);
    const job = await wait(id, "SUCCEEDED");
    expect(job.result).toEqual({ outcome: "FAILED:IMAGE_REFERENCE_MISSING", evidence_id: null });
    const [child] = await children(id);
    // References are read only once the attempt decided to send, before the call is marked sent.
    expect(await call(child as string)).toMatchObject({ state: "OPENED", sent_by_attempt: null, sha256: null });
    expect(await providerCalls("plain:gone")).toBe(0);
  });

  test("a model that takes no references refuses at the child's admission (no silent fallback)", async () => {
    await setProvider("FAKE", "fake-multi");
    try {
      const a = await stored("ref-d");
      const id = await refer("plain:multi", [a], [a.sha256]);
      expect(failure(await wait(id, "FAILED"))).toBe("IMAGE_MODEL_UNSUPPORTED");
      expect(await providerCalls("plain:multi")).toBe(0);
    } finally {
      await setProvider("FAKE", "fake-flat");
    }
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
        (await sql.query("SELECT 1 FROM images.calls WHERE root_job_id = $1 AND state = 'UNKNOWN'", [id])).rowCount ===
        1,
      15_000,
      "the first send is unknown",
    );
    for (const p of others) await h.probe.openGate(`release:${p}`);
    const parent = await wait(id, "SUCCEEDED");
    const outcomes = (parent.result as { outcomes: string[] }).outcomes;
    // The two that never got a slot are refused before sending: the loss stays within the queue limit.
    expect(outcomes.filter((o) => o === "FAILED:IMAGE_PURCHASE_HALTED")).toHaveLength(2);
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
      `INSERT INTO images.calls (job_id, seq, game_id, root_job_id, state, provider, model, sent_by_attempt,
         sender_boot_id, created_at, updated_at)
       VALUES ($1, 0, 'example', $2, 'SENDING', 'FAKE', 'fake-flat', 1, $3, now(), now())`,
      [randomUUID(), id, randomUUID()],
    );
    await h.probe.openGate(`go:decided:${child}`);
    const parent = await wait(id, "SUCCEEDED");
    expect((parent.result as { outcomes: string[] }).outcomes).toEqual(["FAILED:IMAGE_PURCHASE_HALTED"]);
    expect(await providerCalls("plain:halted")).toBe(0);
  });
});

describe("the cost is recorded once", () => {
  test("a manual retry after the image was received delivers it again without buying or charging", async () => {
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
        {
          inputs: [{ role: "pick", ref_kind: "IMAGE_EVIDENCE", ref_id: keptEvidence }],
        },
      )
    ).job.id;
    h.clock.advance(8 * 24 * 60 * 60 * 1000);
    const report = await h.parts.purge("example");
    expect(report.evidence).toBeGreaterThanOrEqual(1);
    const left = (await sql.query<{ id: string }>("SELECT id FROM images.evidence")).rows.map((r) => r.id);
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
    expect((await sql.query("SELECT 1 FROM images.evidence WHERE id = $1", [keptEvidence])).rowCount).toBe(0);
    await expect(h.parts.service.readEvidence("example", keptEvidence)).rejects.toMatchObject({
      code: "EVIDENCE_EXPIRED",
    });
  });

  test("admission's FOR SHARE and the cleanup's FOR UPDATE SKIP LOCKED exclude each other", async () => {
    const id = await root("plain:locked");
    const evidenceId = ((await wait(id, "SUCCEEDED")).result as { evidence_id: string }).evidence_id;
    h.clock.advance(8 * 24 * 60 * 60 * 1000);
    // A Job admission holds the evidence (it was alive when admitted): the cleanup skips it.
    const client = await sql.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT id FROM images.evidence WHERE id = $1 FOR SHARE", [evidenceId]);
      await h.parts.purge("example");
      expect((await sql.query("SELECT 1 FROM images.evidence WHERE id = $1", [evidenceId])).rowCount).toBe(1);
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
      await cleaner.query("SELECT id FROM images.evidence WHERE id = $1 FOR UPDATE SKIP LOCKED", [freshEvidence]);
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
      await cleaner.query("DELETE FROM images.evidence WHERE id = $1", [freshEvidence]);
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
    expect((await sql.query("SELECT 1 FROM images.evidence WHERE id = $1", [evidenceId])).rowCount).toBe(1);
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
    expect((await sql.query("SELECT 1 FROM images.evidence WHERE id = $1", [evidenceId])).rowCount).toBe(1);
    await h.database.transaction((tx) => h.parts.service.unpinItems(tx, [itemB]));
    await h.parts.purge("example");
    expect((await sql.query("SELECT 1 FROM images.evidence WHERE id = $1", [evidenceId])).rowCount).toBe(0);
    expect(await h.storage.readBytes(`evidence/example/${evidenceId}`)).toBeNull();
  });
});

describe("evidence retention setting (user 2026-12-13)", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const evidenceOf = async (prompt: string) =>
    ((await wait(await root(prompt), "SUCCEEDED")).result as { evidence_id: string }).evidence_id;
  const exists = async (id: string) =>
    (await sql.query("SELECT 1 FROM images.evidence WHERE id = $1", [id])).rowCount === 1;
  const listed = (parts: ImagesHarness["parts"], id: string) =>
    h.database.transaction((tx) => parts.useCases.listEvidence(tx, "example", { id: [id], page: 1, page_size: 10 }));
  const download = (parts: ImagesHarness["parts"], id: string) =>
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
        { inputs: [{ role: "pick", ref_kind: "IMAGE_EVIDENCE", ref_id: held }] },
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
    expect(failure(job)).toBe("IMAGE_SEND_DEFERRED");
    expect(job.failure?.retryable).toBe(true);
    // Refused inside step 1's transaction: nothing of it stays in the ledger.
    expect(await call(deferred)).toBeUndefined();
    await h.probe.openGate("release:hold:stop");
    expect(await stopped).toBe(true);
    expect((await wait(inFlight, "SUCCEEDED")).cost).toEqual(PAID);
  });
});
