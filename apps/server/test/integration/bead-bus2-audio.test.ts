// bead-bus2 的音频产品在装配好的宿主上（PostgreSQL + MinIO，worker 在本进程，假音频供应商 `fake-audio`，ADR-0042 §1、§7、§8）：
// 导入非规范音频（MP3）只读文件头、客户端不能传量出或产件写入的属性；本地合成、规整、模型生成三个 Job 产出规范件。
import { beadBus2Game } from "@erp4/game-bead-bus2/module";
import { CANONICAL_SAMPLE_RATE, encodeWav } from "@erp4/sdk/audio";
import { waitUntil } from "@erp4/testkit/jobs";
import { afterAll, beforeAll, expect, test } from "vitest";
import { HOST, type HostHarness, openHostHarness } from "./host-harness.ts";

const GAME = "bead-bus2";
let harness: HostHarness;

beforeAll(async () => {
  harness = await openHostHarness({ games: [beadBus2Game] });
});

afterAll(async () => {
  await harness?.close();
});

// biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely; their shapes are the OpenAPI's.
type Json = Record<string, any>;

async function call(method: "GET" | "POST" | "PUT", url: string, payload?: unknown, headers = {}) {
  const response = await harness.app.inject({
    method,
    url: `/api/games/${GAME}${url}`,
    headers: { ...HOST, ...(method === "GET" ? {} : { "x-client": "CLI" }), ...headers },
    ...(payload === undefined ? {} : { payload: payload as Json }),
  });
  const json = (response.headers["content-type"] ?? "").includes("json");
  return { status: response.statusCode, headers: response.headers, body: (json ? response.json() : {}) as Json };
}

async function importAudio(attributes: Json, bytes: Uint8Array, mediaType: string, key: string) {
  const boundary = "----audio";
  const metadata = { product_id: "audio", attributes, sources: [], import_key: key };
  const payload = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="metadata"\r\n\r\n${JSON.stringify(metadata)}\r\n`,
    ),
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="content"; filename="a"\r\nContent-Type: ${mediaType}\r\n\r\n`,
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
  return { status: response.statusCode, body: response.json() as Json };
}

async function run(type: string, params: Json, expected: "SUCCEEDED" | "FAILED" = "SUCCEEDED"): Promise<Json> {
  const accepted = await call("POST", "/jobs", { type, params });
  expect(accepted.status, JSON.stringify(accepted.body)).toBe(202);
  let last: Json = {};
  await waitUntil(
    async () => {
      last = (await call("GET", `/jobs/${accepted.body.id}`)).body;
      return ["SUCCEEDED", "FAILED", "CANCELED"].includes(last.state);
    },
    60_000,
    `job ${accepted.body.id} settled`,
  );
  expect(last.state, JSON.stringify(last.failure)).toBe(expected);
  return last;
}

const itemOf = async (id: string): Promise<Json> => (await call("GET", `/items/${id}`)).body;

/** MPEG1 Layer III、128 kbps、44.1 kHz 的帧，只有头：读文件头认得出，不必真能解码。 */
const mp3 = (frames: number) => {
  const out = new Uint8Array(frames * 417);
  for (let i = 0; i < frames; i += 1) out.set([0xff, 0xfb, 0x90, 0x00], i * 417);
  return out;
};

const tone = (seconds: number, rate: number) =>
  encodeWav({
    sampleRate: rate,
    channels: [
      Float32Array.from(
        { length: Math.round(seconds * rate) },
        (_, i) => 0.3 * Math.sin((2 * Math.PI * 440 * i) / rate),
      ),
    ],
  });

const IDENTITY = { name: "测试音", description: "一段测试用的音频", type: "SFX" };

test("three pairs of the fake audio provider are set", async () => {
  const current = await call("GET", "/audio-settings");
  const pair = { provider: "FAKE", default_model: "fake-audio" };
  const saved = await call(
    "PUT",
    "/audio-settings",
    { sfx: pair, music: pair, voice: { provider: null, default_model: null } },
    { "if-match": current.headers.etag as string },
  );
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  expect(saved.body.voice).toEqual({ provider: null, default_model: null });
});

test("an imported MP3 keeps its bytes: only the header is read, canonical is false, there are no listening readings", async () => {
  const imported = await importAudio({ ...IDENTITY, type: "MUSIC" }, mp3(40), "audio/mpeg", "mp3-1");
  expect(imported.status, JSON.stringify(imported.body)).toBe(201);
  const attributes = (await itemOf(imported.body.id)).attributes;
  expect(attributes).toMatchObject({ canonical: false, sample_rate: 44_100, channels: 2, type: "MUSIC" });
  expect(attributes.duration_ms).toBeGreaterThan(0);
  expect(attributes).not.toHaveProperty("loudness_lufs");
  expect(attributes).not.toHaveProperty("model");
});

test("the client cannot send what the server measures or a Job writes", async () => {
  for (const name of ["canonical", "duration_ms", "model"]) {
    const sent = await importAudio(
      { ...IDENTITY, [name]: name === "model" ? "x" : 1 },
      tone(0.2, 44_100),
      "audio/wav",
      `s-${name}`,
    );
    expect(sent.status, name).toBe(422);
  }
  const text = await importAudio(IDENTITY, new TextEncoder().encode("not audio"), "audio/wav", "text");
  expect(text.status).toBe(422);
});

test("a canonical WAV import gets the listening readings; silence is imported without them", async () => {
  const canonical = await importAudio(IDENTITY, tone(0.5, CANONICAL_SAMPLE_RATE), "audio/wav", "wav-1");
  expect(canonical.status, JSON.stringify(canonical.body)).toBe(201);
  expect((await itemOf(canonical.body.id)).attributes).toMatchObject({ canonical: true });
  expect((await itemOf(canonical.body.id)).attributes.waveform).toHaveLength(96);
  const silent = encodeWav({ sampleRate: CANONICAL_SAMPLE_RATE, channels: [new Float32Array(CANONICAL_SAMPLE_RATE)] });
  const imported = await importAudio(IDENTITY, silent, "audio/wav", "wav-silent");
  expect(imported.status, JSON.stringify(imported.body)).toBe(201);
  const attributes = (await itemOf(imported.body.id)).attributes;
  expect(attributes).toMatchObject({ canonical: true, duration_ms: 1000 });
  expect(attributes).not.toHaveProperty("loudness_lufs");
});

test("audio_synthesize makes a canonical SFX from a preset", async () => {
  const done = await run("bead_bus2.audio_synthesize", { preset: "ui_click", target_slot: "sfx.ui" });
  const item = await itemOf(done.result.items[0].item_id);
  expect(item.attributes).toMatchObject({ type: "SFX", canonical: true, target_slot: "sfx.ui" });
  expect(item.attributes.loudness_lufs).toBeDefined();
});

test("audio_conform turns a 44.1 kHz import into a canonical item derived from it, inheriting its identity", async () => {
  const source = await importAudio({ ...IDENTITY, type: "VOICE" }, tone(0.6, 44_100), "audio/wav", "conform-src");
  expect(source.status, JSON.stringify(source.body)).toBe(201);
  const done = await run("bead_bus2.audio_conform", { derived_from: [source.body.id] });
  const item = await itemOf(done.result.items[0].item_id);
  expect(item.attributes).toMatchObject({
    name: IDENTITY.name,
    type: "VOICE",
    canonical: true,
    sample_rate: 48_000,
    channels: 1,
  });
  expect(item.sources).toEqual([
    expect.objectContaining({ role: "derived_from", item: expect.objectContaining({ id: source.body.id }) }),
  ]);
});

test("audio_generate buys one fake clip, conforms it and records the model on the item", async () => {
  const done = await run("bead_bus2.audio_generate", {
    type: "SFX",
    prompt: "a short pop",
    name: "啵",
    description: "一声短促的啵",
    duration_ms: 500,
  });
  const item = await itemOf(done.result.items[0].item_id);
  expect(item.attributes).toMatchObject({ type: "SFX", model: "fake-audio", canonical: true });
});

test("a type whose pair is empty is refused: nothing is submitted, the Job ends with AUDIO_PROVIDER_NOT_SET", async () => {
  const failed = await run(
    "bead_bus2.audio_generate",
    { type: "VOICE", prompt: "你好", name: "你好", description: "问候" },
    "FAILED",
  );
  expect(failed.failure.code).toBe("AUDIO_PROVIDER_NOT_SET");
});
