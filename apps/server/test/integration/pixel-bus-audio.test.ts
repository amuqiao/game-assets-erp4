// pixel-bus 的音频产品在装配好的宿主上（PostgreSQL + MinIO，worker 在本进程，假音频供应商 `fake-audio`，ADR-0042 §1、§7、§8）：
// 导入非规范音频（MP3）只读文件头、客户端不能传量出或产件写入的属性；本地合成、规整、模型生成三个 Job 产出规范件。
import { pixelBusGame } from "@erp4/game-pixel-bus/module";
import { audioActivation } from "@erp4/sdk";
import { CANONICAL_SAMPLE_RATE, conformAudio, encodeWav, measureAudio } from "@erp4/sdk/audio";
import { waitUntil } from "@erp4/testkit/jobs";
import { afterAll, beforeAll, expect, test } from "vitest";
import { HOST, type HostHarness, openHostHarness } from "./host-harness.ts";

const GAME = "pixel-bus";
let harness: HostHarness;

beforeAll(async () => {
  harness = await openHostHarness({ games: [pixelBusGame] });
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
  const metadata = {
    product_id: "audio",
    attributes: { production_usage: "production", ...attributes },
    sources: [],
    import_key: key,
  };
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
  const done = await run("pixel_bus.audio_synthesize", { preset: "ui_click", target_slot: "sfx.ui" });
  const item = await itemOf(done.result.items[0].item_id);
  expect(item.attributes).toMatchObject({ type: "SFX", canonical: true, target_slot: "sfx.ui" });
  expect(item.attributes.loudness_lufs).toBeDefined();
});

test("audio_conform turns a 44.1 kHz import into a canonical item derived from it, inheriting its identity", async () => {
  const source = await importAudio({ ...IDENTITY, type: "VOICE" }, tone(0.6, 44_100), "audio/wav", "conform-src");
  expect(source.status, JSON.stringify(source.body)).toBe(201);
  const done = await run("pixel_bus.audio_conform", { derived_from: [source.body.id] });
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

test("boarding selection produces a separate delivery candidate and preserves every byte of the original", async () => {
  const bytes = tone(0.5, 44_100);
  const imported = await importAudio({ ...IDENTITY, target_slot: "sfx.board" }, bytes, "audio/wav", "board-source");
  expect(imported.status, JSON.stringify(imported.body)).toBe(201);
  const itemId = imported.body.id;
  const done = await run("pixel_bus.audio_conform", {
    derived_from: [itemId],
    target_slot: "sfx.board",
    selection: { start_ms: 50, end_ms: 300, fade_out_ms: 5 },
  });
  expect(done.params).toMatchObject({
    derived_from: [itemId],
    selection: { start_ms: 50, end_ms: 300, fade_out_ms: 5 },
  });
  const delivery = await itemOf(done.result.items[0].item_id);
  expect(delivery.id).not.toBe(itemId);
  expect(delivery.attributes).toMatchObject({ canonical: true, duration_ms: 250 });
  expect(delivery.sources).toMatchObject([{ role: "derived_from", item: { id: itemId } }]);
  const original = await itemOf(itemId);
  expect(original.attributes).toMatchObject({ canonical: false, duration_ms: 500 });
  const downloaded = await harness.app.inject({
    method: "GET",
    url: `/api/games/${GAME}/items/${itemId}/content`,
    headers: HOST,
  });
  expect(downloaded.statusCode).toBe(200);
  expect(downloaded.rawPayload).toEqual(Buffer.from(bytes));
});

test("audio_generate buys one fake clip, conforms it and records the model on the item", async () => {
  const done = await run("pixel_bus.audio_generate", {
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
    "pixel_bus.audio_generate",
    { type: "VOICE", prompt: "你好", name: "你好", description: "问候" },
    "FAILED",
  );
  expect(failed.failure.code).toBe("AUDIO_PROVIDER_NOT_SET");
});

test("formal audio slots reject wrong targets, loops and imported channels before any placement", async () => {
  const exports = await call("GET", "/exporters");
  const contract = exports.body.items.find((row: Json) => row.format === "asset-pack").contracts[0];
  const created = await call("POST", "/albums", {
    name: "声音规范验收",
    exporter: "asset-pack",
    contract_digest: contract.digest,
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const path = `/albums/${created.body.id}`;
  const cells = (await call("GET", `${path}/cells`)).body.cells as Json[];
  const key = (name: string) =>
    cells.find((c) => c.slot_id === created.body.slots.find((s: Json) => s.name === name).id)?.id;
  const generated = await run("pixel_bus.audio_synthesize", {
    target_slot: "sfx.board",
    name: "上车",
    description: "短反馈",
    category: "toys",
    recipe: {
      duration_seconds: 0.12,
      layers: [
        { source: "sine", frequency_hz: 520, frequency_end_hz: 780, attack_seconds: 0.003, decay_seconds: 0.06 },
      ],
      seed: 17,
    },
  });
  const id = generated.result.items[0].item_id;
  const write = (target: string, item: string, preview = false) =>
    call("POST", `${path}:set-cells${preview ? "?validate_only=true" : ""}`, {
      changes: [{ cell_id: key(target), expected_item_id: null, item_id: item }],
    });
  for (const preview of [true, false]) {
    const wrong = await write("sfx.ui.select", id, preview);
    expect(wrong.status, JSON.stringify(wrong.body)).toBe(409);
    expect(JSON.stringify(wrong.body)).toContain("CELL_SPEC_MISMATCH");
  }
  const good = await write("sfx.board", id);
  expect(good.status, JSON.stringify(good.body)).toBe(200);
  const raw = await harness.app.inject({ method: "GET", url: `/api/games/${GAME}/items/${id}/content`, headers: HOST });
  expect(raw.statusCode).toBe(200);
  const mono = encodeWav(
    conformAudio(
      { sampleRate: 48000, channels: [Float32Array.from({ length: 5760 }, (_, i) => Math.sin(i * 0.092) * 0.4)] },
      {
        channels: 1,
        target_lufs: -20,
        true_peak_ceiling_db: -1,
        max_limiter_gain_db: 8,
        max_head_silence_ms: 0,
        max_tail_silence_ms: 0,
        max_duration_ms: 180,
      },
    ).pcm,
  );
  for (const attributes of [{ loopable: true }, {}]) {
    const candidate = await importAudio(
      { ...IDENTITY, ...attributes, target_slot: "sfx.ui.select" },
      mono,
      "audio/wav",
      "external-" + ("loopable" in attributes ? "loop" : "unspecified"),
    );
    expect(candidate.status).toBe(201);
    for (const preview of [true, false]) {
      const refused = await write("sfx.ui.select", candidate.body.id, preview);
      expect(refused.status).toBe(409);
      expect(JSON.stringify(refused.body)).toContain("CELL_SPEC_MISMATCH");
    }
  }
  const external = await importAudio(
    { ...IDENTITY, name: "外部导入选中音", loopable: false, target_slot: "sfx.ui.select" },
    mono,
    "audio/wav",
    "external-select",
  );
  expect(external.status, JSON.stringify(external.body)).toBe(201);
  expect((await write("sfx.ui.select", external.body.id)).status).toBe(200);
  const stereo = encodeWav({
    sampleRate: 48000,
    channels: [new Float32Array(6000).fill(0.15), new Float32Array(6000).fill(0.15)],
  });
  const badChannels = await importAudio(
    { ...IDENTITY, loopable: false, target_slot: "sfx.ui.open" },
    stereo,
    "audio/wav",
    "wrong-channels",
  );
  expect(badChannels.status).toBe(201);
  expect((await write("sfx.ui.open", badChannels.body.id)).status).toBe(409);
  const unfinished = await run("pixel_bus.audio_generate", {
    type: "MUSIC",
    target_slot: "music.bgm",
    prompt: "test instrumental",
    name: "待循环音乐",
    description: "保留制作候选",
    duration_ms: 2000,
  });
  expect((await write("music.bgm", unfinished.result.items[0].item_id)).status).toBe(409);
  const ch = Float32Array.from({ length: 96000 }, (_, i) => 0.3 * Math.cos((2 * Math.PI * 440 * i) / 48000));
  ch[ch.length - 1] = -0.3;
  const badLoopPcm = conformAudio(
    { sampleRate: 48000, channels: [ch, ch.slice()] },
    {
      channels: 2,
      target_lufs: -16,
      true_peak_ceiling_db: -1,
      max_limiter_gain_db: 8,
      max_head_silence_ms: 0,
      max_tail_silence_ms: 0,
      max_duration_ms: 3000,
    },
  ).pcm;
  const badLoopBytes = encodeWav(badLoopPcm);
  const badLoopReadings = measureAudio(badLoopBytes);
  expect(Math.abs(badLoopReadings.loudness_lufs + 16)).toBeLessThanOrEqual(1);
  expect(badLoopReadings.true_peak_db).toBeLessThanOrEqual(-1);
  expect(badLoopReadings.seam_jump).toBeGreaterThan(0.08);
  const spoofed = await importAudio(
    { ...IDENTITY, type: "MUSIC", target_slot: "music.bgm", loopable: true },
    badLoopBytes,
    "audio/wav",
    "spoofed-loop",
  );
  expect(spoofed.status, JSON.stringify(spoofed.body)).toBe(201);
  expect((await write("music.bgm", spoofed.body.id)).status).toBe(409);
  const after = (await call("GET", `${path}/cells`)).body.cells as Json[];
  expect(after.find((c) => c.id === key("sfx.ui.open"))?.item).toBeNull();
});

test("audio groups route a generated cue into a separately traceable free conform job", async () => {
  const design = pixelBusGame.audio_design;
  const contract = pixelBusGame.asset_contracts?.[0];
  if (!design || !contract) throw Error("missing asset contract");
  const common = { activation: audioActivation(design, contract), direction_id: "toy", style: "清脆", rounds: 1 };
  const done = await run("pixel_bus.audio_generate_batch", {
    ...common,
    entries: [
      { key: "sfx.board", brief: "落座", duration_ms: 500 },
      { key: "music.bgm", brief: "循环配乐", duration_ms: 3000 },
    ],
  });
  const music = await itemOf(done.result.entries[1].item_id);
  expect(music.attributes).toMatchObject({ target_slot: "music.bgm", channels: 2 });
  // 模型原声不声明可循环，由后续规整确定（ADR-0042 §11）。
  expect(music.attributes).not.toHaveProperty("loopable");
  const source = done.result.entries[0].item_id;
  const generated = await itemOf(source);
  expect(generated.attributes).toMatchObject({ model: "fake-audio", canonical: true, target_slot: "sfx.board" });
  const made = await run("pixel_bus.audio_conform_batch", {
    ...common,
    entries: [{ key: "sfx.ui.select", brief: "再次落座", source }],
  });
  const conformed = await itemOf(made.result.entries[0].item_id);
  expect(conformed.attributes).toMatchObject({ canonical: true, target_slot: "sfx.ui.select" });
  expect(conformed.sources).toMatchObject([{ role: "derived_from", item: { id: source } }]);
});
