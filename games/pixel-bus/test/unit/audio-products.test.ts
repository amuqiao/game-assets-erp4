// 音频产品 `audio`（ERP4 ADR-0042 §1、§3、§4、§7、§8、§12，M11 阶段 3c）：原件只读文件头、读数（非规范件只有技术参数）、身份属性，
// 本地合成、规整与模型生成三个 Job 的件、属性、报告与失败码。规整令牌不在这里写死：断言不变量，需要固定参数的自己注入。
import { createHash } from "node:crypto";
import { REPORT_MEDIA_TYPE, ReportDocumentSchema } from "@erp4/sdk";
import { CANONICAL_SAMPLE_RATE, encodeWav, measureAudio, type Pcm, synthesize } from "@erp4/sdk/audio";
import { runJob, type TestInputItem } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { pixelBusGame } from "../../module.ts";
import {
  AUDIO_CATEGORIES,
  AUDIO_TOKENS,
  audio,
  conformWaveform,
  LEVEL_AXIS_DEFAULT,
  levelRuler,
  measureAudioAttributes,
  presetRecipe,
  readAudioCategories,
  readAudioTokens,
  readSfxPresets,
  SFX_PRESETS,
  seamChart,
  spectrogramBlock,
  validateAudioContent,
} from "../../src/server/audio/index.ts";

const reportOf = (bytes: Uint8Array) => ReportDocumentSchema.parse(JSON.parse(new TextDecoder().decode(bytes)));
const titles = (bytes: Uint8Array) =>
  reportOf(bytes).blocks.map((b) => (b.kind === "SECTION" ? `${b.kind}:${b.title}` : b.kind));

/** 一段确定的双声道音：给定采样率的正弦加一点节奏，时长 `seconds`。 */
function tone(seconds: number, sampleRate = CANONICAL_SAMPLE_RATE, amplitude = 0.3): Pcm {
  const n = Math.round(seconds * sampleRate);
  const left = Float32Array.from({ length: n }, (_, i) => amplitude * Math.sin((2 * Math.PI * 440 * i) / sampleRate));
  return { sampleRate, channels: [left, left.slice()] };
}

const reference = (pcm: Pcm): TestInputItem => {
  const content = encodeWav(pcm);
  return {
    item_id: "ra-1",
    product: "audio",
    attributes: { production_usage: "production", name: "导入的音频", description: "一段导入的测试音", type: "SFX" },
    content,
    media_type: "audio/wav",
  };
};

/** 最小的 MP3 件：MPEG1 Layer III、128 kbps、44.1 kHz 的帧，只有头（读文件头不解码）。 */
function mp3(frames: number): Uint8Array {
  const out = new Uint8Array(frames * 417);
  for (let i = 0; i < frames; i += 1) out.set([0xff, 0xfb, 0x90, 0x00], i * 417);
  return out;
}

describe("audio content", () => {
  test("is importable; only the header is read: WAV and MP3 pass, text and a headerless WAV do not", () => {
    expect(audio.importable).toBe(true);
    expect(validateAudioContent(encodeWav(tone(0.2)))).toEqual([]);
    expect(validateAudioContent(mp3(10))).toEqual([]);
    expect(validateAudioContent(new TextEncoder().encode("not audio"))).toHaveLength(1);
    expect(validateAudioContent(encodeWav(tone(0.2)).subarray(0, 20))).toHaveLength(1);
  });

  test("a canonical WAV gets the technical and listening readings; every reading is a declared MEASURED attribute", () => {
    const readings = measureAudioAttributes(encodeWav(tone(1)));
    const measured = audio.attributes.filter((a) => a.source === "MEASURED").map((a) => a.name);
    expect(Object.keys(readings).sort()).toEqual([...measured].sort());
    expect(readings.canonical).toBe(true);
    expect((readings.waveform as number[]).length).toBe(96);
    expect(audio.media.waveform).toBe("waveform");
  });

  test("any other file gets only the technical readings and canonical false; silence is not an error", () => {
    const other = measureAudioAttributes(encodeWav(tone(0.5, 44_100)));
    expect(Object.keys(other).sort()).toEqual(["canonical", "channels", "duration_ms", "sample_rate"]);
    expect(other).toMatchObject({ canonical: false, sample_rate: 44_100, channels: 2 });
    expect(measureAudioAttributes(mp3(10))).toMatchObject({ canonical: false, sample_rate: 44_100 });
    const silent: Pcm = { sampleRate: CANONICAL_SAMPLE_RATE, channels: [new Float32Array(48_000)] };
    const readings = measureAudioAttributes(encodeWav(silent));
    expect(readings).toMatchObject({ canonical: true, duration_ms: 1000 });
    expect(readings).not.toHaveProperty("loudness_lufs");
  });

  test("the listening readings and `model` are optional; `model` is PRODUCED, the technical readings are required", () => {
    const byName = new Map(audio.attributes.map((a) => [a.name, a]));
    for (const name of [
      "loudness_lufs",
      "true_peak_db",
      "head_silence_ms",
      "tail_silence_ms",
      "waveform",
      "seam_level_db",
      "seam_jump",
    ])
      expect(byName.get(name)).toMatchObject({ source: "MEASURED", required: false });
    for (const name of ["duration_ms", "channels", "sample_rate", "canonical"])
      expect(byName.get(name)).toMatchObject({ source: "MEASURED", required: true });
    expect(byName.get("model")).toMatchObject({ source: "PRODUCED", required: false });
  });
});

/** 报告里（含收起的节）所有某种块。 */
function blocksOf(bytes: Uint8Array, kind: "CHART" | "HEATMAP") {
  const found: { kind: string; title: string; summary: string; view?: string }[] = [];
  const walk = (blocks: readonly { kind: string }[]) => {
    for (const block of blocks) {
      if (block.kind === "SECTION") walk((block as unknown as { blocks: { kind: string }[] }).blocks);
      else if (block.kind === kind) found.push(block as never);
    }
  };
  walk(reportOf(bytes).blocks);
  return found;
}

describe("audio report charts (ADR-0042 §12)", () => {
  test("a conformed sfx carries the level ruler, the waveform and the spectrogram, each with a one-line summary", async () => {
    const { output } = await runJob(
      pixelBusGame,
      "pixel_bus.audio_conform",
      { target_slot: "sfx.in", category: "toys", derived_from: ["ra-1"] },
      { inputs: { derived_from: [reference(tone(0.8, 44_100, 0.1))] } },
    );
    const bytes = output?.items[0]?.report?.bytes ?? new Uint8Array();
    const charts = blocksOf(bytes, "CHART");
    expect(charts.map((c) => c.title)).toEqual(["电平尺", "规整前后的波形"]);
    const [heat] = blocksOf(bytes, "HEATMAP");
    expect(heat?.view).toBe("SPECTROGRAM");
    for (const block of [...charts, heat]) expect(block?.summary.length).toBeGreaterThan(0);
  });

  test("a looped music adds the seam chart in its 循环 step", async () => {
    const { output } = await runJob(
      pixelBusGame,
      "pixel_bus.audio_conform",
      {
        type: "MUSIC",
        target_slot: "music.bgm",
        category: "music",
        derived_from: ["ra-1"],
        loop: { crossfade_ms: 300 },
      },
      { inputs: { derived_from: [reference(tone(3))] } },
    );
    const titlesOf = blocksOf(output?.items[0]?.report?.bytes ?? new Uint8Array(), "CHART").map((c) => c.title);
    expect(titlesOf).toEqual(["电平尺", "规整前后的波形", "循环接缝"]);
  });

  test("the level ruler widens its axis to hold every point, band and rule, and says whether the target was met", () => {
    const spec = { target_lufs: -14, true_peak_ceiling_db: -1, tolerance_lu: 1 };
    const conform = {
      source_sample_rate: 48_000,
      source_channels: 1,
      source_loudness_lufs: -62.3,
      source_true_peak_db: 3.4,
      truncated_ms: 0,
      trimmed_head_ms: 0,
      trimmed_tail_ms: 0,
      gain_db: 48.1,
      limiter_gain_db: 0,
    };
    const final = { loudness_lufs: -14.2, true_peak_db: -1.4 } as Parameters<typeof levelRuler>[2];
    const wide = levelRuler(spec, conform, final);
    expect(wide.x.min).toBeLessThan(LEVEL_AXIS_DEFAULT.min);
    expect(wide.x.max).toBeGreaterThan(LEVEL_AXIS_DEFAULT.max);
    expect(wide.summary).toContain("在目标 ±1 内");
    const missed = levelRuler(spec, conform, { ...final, loudness_lufs: -18 });
    expect(missed.summary).toContain("偏离目标");
    const calm = levelRuler(spec, { ...conform, source_loudness_lufs: -20, source_true_peak_db: -6 }, final);
    expect([calm.x.min, calm.x.max]).toEqual([LEVEL_AXIS_DEFAULT.min, LEVEL_AXIS_DEFAULT.max]);
    for (const chart of [wide, missed, calm])
      expect(() => reportOf(new TextEncoder().encode(JSON.stringify({ blocks: [chart] })))).not.toThrow();
  });

  test("the waveform chart marks what was cut, and the seam chart and spectrogram validate as blocks", () => {
    const padded = new Float32Array(48_000 * 2);
    padded.set(tone(1).channels[0] as Float32Array, 24_000);
    const before: Pcm = { sampleRate: 48_000, channels: [padded] };
    const conformed: Pcm = { sampleRate: 48_000, channels: [(tone(1).channels[0] as Float32Array).slice()] };
    const chart = conformWaveform(before, conformed, {
      source_sample_rate: 48_000,
      source_channels: 1,
      source_loudness_lufs: -20,
      source_true_peak_db: -6,
      truncated_ms: 0,
      trimmed_head_ms: 500,
      trimmed_tail_ms: 500,
      gain_db: 3,
      limiter_gain_db: 0,
    });
    expect(chart.bands?.map((b) => b.name)).toEqual([expect.stringContaining("首部"), expect.stringContaining("尾部")]);
    const seam = seamChart(conformed, { seam_level_db: 0.4, seam_jump: 0.01 });
    const heat = spectrogramBlock(conformed);
    expect(() => reportOf(new TextEncoder().encode(JSON.stringify({ blocks: [chart, seam, heat] })))).not.toThrow();
  });
});

describe("identity attributes (ADR-0042 §4)", () => {
  test("the product shows its description under the name; `type` is a required key ENUM; it loops by `loopable`", () => {
    expect(audio.title_attribute).toBe("name");
    expect(audio.description_attribute).toBe("description");
    const byName = new Map(audio.attributes.map((a) => [a.name, a]));
    expect(byName.get("name")).toMatchObject({ type: "STRING", required: true, source: "GIVEN", key: true });
    expect(byName.get("description")).toMatchObject({ type: "STRING", required: true, source: "GIVEN" });
    expect(byName.get("type")).toMatchObject({ type: "ENUM", required: true, source: "GIVEN", key: true });
    expect(byName.get("type")?.enum_values?.map((e) => e.value)).toEqual(["SFX", "MUSIC", "VOICE"]);
    expect(audio.media.loop).toBe("loopable");
    expect(byName.get("loopable")).toMatchObject({ type: "BOOLEAN", required: false, source: "GIVEN", key: true });
  });

  test("the category is an optional enum from the data file; the other given attributes are optional", () => {
    const category = audio.attributes.find((a) => a.name === "category");
    expect(category).toMatchObject({ type: "ENUM", required: false, source: "GIVEN", key: true });
    expect(category?.enum_values?.map((e) => e.value)).toEqual(AUDIO_CATEGORIES.map((c) => c.key));
    for (const name of ["origin", "target_slot", "bpm", "musical_key", "speaker", "voice", "language", "transcript"])
      expect(audio.attributes.find((a) => a.name === name)).toMatchObject({ required: false, source: "GIVEN" });
  });

  test("image references are granted sources of reference images; derived_from points at audio", () => {
    expect(audio.sources?.find((x) => x.role === "image_references")).toMatchObject({
      product: "reference_image",
      reference: true,
      required: false,
    });
    expect(audio.sources?.find((x) => x.role === "derived_from")).toMatchObject({ product: "audio", required: false });
  });

  test("the category file is validated at read time", () => {
    const [first] = AUDIO_CATEGORIES;
    expect(() => readAudioCategories({ note: "", categories: [first, first] })).toThrow(/duplicate/);
    expect(() => readAudioCategories({ note: "", categories: [{ ...first, key: "Bad Key" }] })).toThrow(/invalid/);
  });
});

describe("tokens and presets", () => {
  test("every preset expands to a recipe the synthesizer accepts", () => {
    for (const preset of SFX_PRESETS) expect(() => synthesize(presetRecipe(preset))).not.toThrow();
  });

  test("invalid tokens and duplicate preset names are refused at read time", () => {
    expect(() => readAudioTokens({ ...AUDIO_TOKENS, sfx: { ...AUDIO_TOKENS.sfx, target_lufs: 5 } })).toThrow(/invalid/);
    const [first] = SFX_PRESETS;
    expect(() => readSfxPresets({ note: "", presets: [first, first] })).toThrow(/duplicate/);
  });
});

describe("pixel_bus.audio_synthesize", () => {
  test("a preset gives a canonical mono WAV within the true-peak ceiling, with a 合成 and a 规整 step", async () => {
    const preset = SFX_PRESETS[0]?.name as string;
    const { output } = await runJob(pixelBusGame, "pixel_bus.audio_synthesize", {
      target_slot: "test.feedback",
      preset,
    });
    const [item] = output?.items ?? [];
    const chosen = SFX_PRESETS[0];
    expect(item?.attributes).toEqual({
      production_usage: "production",
      loopable: false,
      name: chosen?.title,
      description: chosen?.description,
      category: chosen?.category,
      type: "SFX",
      target_slot: "test.feedback",
    });
    expect(item?.content.media_type).toBe("audio/wav");
    const readings = measureAudio(item?.content.bytes ?? new Uint8Array());
    expect(readings.channels).toBe(AUDIO_TOKENS.sfx.channels);
    expect(readings.true_peak_db).toBeLessThanOrEqual(AUDIO_TOKENS.sfx.true_peak_ceiling_db);
    expect(item?.report?.media_type).toBe(REPORT_MEDIA_TYPE);
    expect(titles(item?.report?.bytes ?? new Uint8Array())).toEqual([
      "TABLE",
      "CHART",
      "SECTION:合成",
      "SECTION:规整",
      "SECTION:声谱",
    ]);
  });

  test("the same params give the same bytes; a different seed with a noise preset differs", async () => {
    const hash = async (params: Record<string, unknown>) => {
      const { output } = await runJob(pixelBusGame, "pixel_bus.audio_synthesize", params);
      return createHash("sha256")
        .update(output?.items[0]?.content.bytes ?? new Uint8Array())
        .digest("hex");
    };
    const noisy = SFX_PRESETS.find((p) => p.source === "noise")?.name as string;
    const params = { target_slot: "sfx.x", preset: noisy, seed: 1 };
    expect(await hash(params)).toBe(await hash(params));
    expect(await hash(params)).not.toBe(await hash({ ...params, seed: 2 }));
  });

  test("a recipe works; neither or both of preset and recipe are refused", async () => {
    const recipe = { duration_seconds: 0.3, layers: [{ source: "sine", decay_seconds: 0.2 }] };
    const identity = { name: "测试音", description: "一声测试用的正弦", category: "designed" };
    const { output } = await runJob(pixelBusGame, "pixel_bus.audio_synthesize", {
      target_slot: "sfx.r",
      recipe,
      ...identity,
    });
    expect(output?.items).toHaveLength(1);
    expect(output?.items[0]?.attributes).toMatchObject(identity);
    await expect(runJob(pixelBusGame, "pixel_bus.audio_synthesize", { target_slot: "sfx.r" })).rejects.toThrow();
    // 配方没有预设可继承，名称、描述与分类缺一不可。
    await expect(
      runJob(pixelBusGame, "pixel_bus.audio_synthesize", { target_slot: "sfx.r", recipe, name: "测试音" }),
    ).rejects.toThrow();
    await expect(
      runJob(pixelBusGame, "pixel_bus.audio_synthesize", {
        target_slot: "sfx.r",
        recipe,
        ...identity,
        preset: SFX_PRESETS[0]?.name,
      }),
    ).rejects.toThrow();
  });
});

describe("pixel_bus.audio_conform", () => {
  const run = (pcm: Pcm, extra: Record<string, unknown> = {}, attributes: Record<string, string> = {}) =>
    runJob(
      pixelBusGame,
      "pixel_bus.audio_conform",
      { target_slot: "sfx.in", category: "toys", derived_from: ["ra-1"], ...extra },
      {
        inputs: {
          derived_from: [
            {
              ...reference(pcm),
              attributes: { production_usage: "production", ...reference(pcm).attributes, ...attributes },
            },
          ],
        },
      },
    );

  test("boarding preserves a full take above its suggested duration and cuts only the chosen range", async () => {
    const pcm = tone(0.5, 44_100, 0.2);
    pcm.channels[0]?.fill(0, 0, 4410);
    pcm.channels[0]?.fill(0, 17640);
    const full = await run(pcm, { target_slot: "sfx.board" });
    const edited = await run(pcm, {
      target_slot: "sfx.board",
      selection: { start_ms: 80, end_ms: 330, fade_out_ms: 6 },
    });
    expect(measureAudio(full.output?.items[0]?.content.bytes ?? new Uint8Array()).duration_ms).toBe(500);
    expect(measureAudio(edited.output?.items[0]?.content.bytes ?? new Uint8Array()).duration_ms).toBe(250);
  });

  test("exact selection preserves silence and millisecond boundaries independently of source rate", async () => {
    const pcm = tone(1, 44100, 0.2);
    for (const channel of pcm.channels) {
      channel.fill(0, 0, 8820);
      channel.fill(0, 13230);
    }
    const selection = { start_ms: 100, end_ms: 389, fade_in_ms: 5, fade_out_ms: 15 };
    const { output } = await run(pcm, { selection });
    const wav = output?.items[0]?.content.bytes ?? new Uint8Array();
    expect(wav.byteLength).toBe(44 + 289 * 48 * 2);
    expect(measureAudio(wav).head_silence_ms).toBeGreaterThan(90);
    expect(measureAudio(wav).tail_silence_ms).toBeGreaterThan(80);
    await expect(run(pcm, { selection: { ...selection, end_ms: 1050 } })).rejects.toMatchObject({
      code: "PIXEL_BUS_AUDIO_RANGE",
    });
    await expect(
      run(pcm, { selection: { ...selection, end_ms: 995 }, target_slot: "sfx.car.start" }),
    ).rejects.toMatchObject({ code: "PIXEL_BUS_AUDIO_RANGE" });
    await expect(run(pcm, { selection, trim: { start_ms: 0, length_ms: 500 } })).rejects.toThrow();
    await expect(run(pcm, { selection: { ...selection, fade_out_ms: 300 } })).rejects.toThrow();
  });

  test("a 44.1 kHz stereo sound becomes a canonical mono SFX (the source's type); the report records the source format and rates", async () => {
    const { output } = await run(tone(0.8, 44_100, 0.1));
    const [item] = output?.items ?? [];
    const readings = measureAudio(item?.content.bytes ?? new Uint8Array());
    expect(readings.channels).toBe(AUDIO_TOKENS.sfx.channels);
    expect(readings.true_peak_db).toBeLessThanOrEqual(AUDIO_TOKENS.sfx.true_peak_ceiling_db);
    expect(item?.attributes.type).toBe("SFX");
    expect(titles(item?.report?.bytes ?? new Uint8Array())).toEqual([
      "TABLE",
      "CHART",
      "SECTION:来源",
      "SECTION:规整",
      "SECTION:声谱",
    ]);
    const text = JSON.stringify(reportOf(item?.report?.bytes ?? new Uint8Array()));
    expect(text).toContain("WAV");
    expect(text).toContain("44100");
  });

  test("the type picks the target: music keeps stereo, voice is mono; `type` overrides the source's", async () => {
    const music = await run(tone(2), { type: "MUSIC" });
    const voice = await run(tone(1), { type: "VOICE" });
    expect(music.output?.items[0]?.attributes.type).toBe("MUSIC");
    expect(measureAudio(music.output?.items[0]?.content.bytes ?? new Uint8Array()).channels).toBe(
      AUDIO_TOKENS.music.channels,
    );
    expect(measureAudio(voice.output?.items[0]?.content.bytes ?? new Uint8Array()).channels).toBe(
      AUDIO_TOKENS.voice.channels,
    );
  });

  test("name, description, category and slot are inherited from the source unless given", async () => {
    const inherited = await run(
      tone(0.5),
      { category: undefined, target_slot: undefined },
      { category: "toys", target_slot: "sfx.src" },
    );
    expect(inherited.output?.items[0]?.attributes).toMatchObject({
      name: "导入的音频",
      description: "一段导入的测试音",
      category: "toys",
      target_slot: "sfx.src",
    });
    const given = await run(tone(0.5), { name: "新名", description: "新描述" });
    expect(given.output?.items[0]?.attributes).toMatchObject({ name: "新名", description: "新描述" });
    await expect(run(tone(0.5), { category: "not_a_category" })).rejects.toThrow();
  });

  test("`model` is copied from the one source that has it, and left out when it has none", async () => {
    const made = await run(tone(0.5), {}, { model: "lyria-3.5" });
    expect(made.output?.items[0]?.attributes.model).toBe("lyria-3.5");
    const imported = await run(tone(0.5));
    expect(Object.keys(imported.output?.items[0]?.attributes ?? {})).not.toContain("model");
  });

  test("BPM and key are stored only when given", async () => {
    const plain = await run(tone(2), { type: "MUSIC" });
    expect(Object.keys(plain.output?.items[0]?.attributes ?? {})).not.toContain("bpm");
    const tagged = await run(tone(2), { type: "MUSIC", bpm: 120, musical_key: "C 大调" });
    expect(tagged.output?.items[0]?.attributes).toMatchObject({ bpm: 120, musical_key: "C 大调" });
  });

  test("trim shortens the sound and adds a 截取 step", async () => {
    const { output } = await run(tone(2), { trim: { start_ms: 100, length_ms: 500 } });
    const [item] = output?.items ?? [];
    const readings = measureAudio(item?.content.bytes ?? new Uint8Array());
    expect(readings.duration_ms).toBeLessThanOrEqual(500);
    expect(titles(item?.report?.bytes ?? new Uint8Array())).toContain("SECTION:截取");
  });

  test("a loop makes it loopable, shorter by the crossfade, with a 循环 step", async () => {
    const plain = await run(tone(4), { type: "MUSIC" });
    const looped = await run(tone(4), { type: "MUSIC", loop: { crossfade_ms: 500 } });
    const [a] = plain.output?.items ?? [];
    const [b] = looped.output?.items ?? [];
    expect(a?.attributes).toHaveProperty("loopable", false);
    expect(b?.attributes).toMatchObject({ loopable: true });
    const [ra, rb] = [a, b].map((i) => measureAudio(i?.content.bytes ?? new Uint8Array()));
    expect((ra?.duration_ms ?? 0) - (rb?.duration_ms ?? 0)).toBeCloseTo(500, -1);
    expect(titles(b?.report?.bytes ?? new Uint8Array())).toContain("SECTION:循环");
  });

  test("a compressed source is decoded by the Job, not by the api: an MP3 of empty frames decodes to silence and fails AUDIO_SILENT", async () => {
    await expect(
      runJob(
        pixelBusGame,
        "pixel_bus.audio_conform",
        { derived_from: ["ra-1"] },
        { inputs: { derived_from: [{ ...reference(tone(0.2)), content: mp3(3), media_type: "audio/mpeg" }] } },
      ),
    ).rejects.toMatchObject({ code: "AUDIO_SILENT" });
  });

  test("failures carry declared codes: silence is AUDIO_SILENT, text is PIXEL_BUS_AUDIO_UNUSABLE, a bad range is PIXEL_BUS_AUDIO_RANGE", async () => {
    const silent: Pcm = { sampleRate: CANONICAL_SAMPLE_RATE, channels: [new Float32Array(24_000)] };
    await expect(run(silent)).rejects.toMatchObject({ code: "AUDIO_SILENT" });
    await expect(
      runJob(
        pixelBusGame,
        "pixel_bus.audio_conform",
        { derived_from: ["ra-1"] },
        {
          inputs: {
            derived_from: [
              { ...reference(tone(0.2)), content: new TextEncoder().encode("not audio"), media_type: "audio/wav" },
            ],
          },
        },
      ),
    ).rejects.toMatchObject({ code: "PIXEL_BUS_AUDIO_UNUSABLE" });
    await expect(run(tone(1), { type: "MUSIC", loop: { crossfade_ms: 20_000 } })).rejects.toMatchObject({
      code: "PIXEL_BUS_AUDIO_RANGE",
    });
  });
});

describe("pixel_bus.audio_generate", () => {
  const evidenceOf = (pcm: Pcm) => ({ id: "ev-1", media_type: "audio/wav", content: encodeWav(pcm) });
  const params = { type: "MUSIC", prompt: "calm loop", name: "关内音乐", description: "轻快的关内背景音乐" };
  const succeeded = (extra: Record<string, unknown> = {}) => ({
    stubs: {
      "audio.generate": () => ({
        result: { evidence_id: "ev-1", model: "lyria-3.5", ...extra },
        audio_evidence: [evidenceOf(tone(3, 44_100, 0.2))],
      }),
    },
  });

  test("preserves the full purchased clip byte for byte and records the model; the report holds the request and the returned text", async () => {
    const calls: unknown[] = [];
    const { output, submitted } = await runJob(
      pixelBusGame,
      "pixel_bus.audio_generate",
      { ...params, duration_ms: 30_000, bpm: 100 },
      {
        stubs: {
          "audio.generate": (call) => {
            calls.push(call.params);
            return {
              result: { evidence_id: "ev-1", model: "lyria-3.5", text: "[Verse]\nla la" },
              audio_evidence: [evidenceOf(tone(3, 44_100, 0.2))],
            };
          },
        },
      },
    );
    // The platform gets the request as given: structured fields as they are, only those the caller set.
    expect(calls).toEqual([{ type: "MUSIC", prompt: "calm loop", duration_ms: 30_000, bpm: 100 }]);
    expect(submitted).toHaveLength(1);
    const [item] = output?.items ?? [];
    expect(item?.attributes).toMatchObject({
      ...{ name: params.name, type: "MUSIC", model: "lyria-3.5", bpm: 100 },
    });
    expect(item?.attributes.loopable).toBeUndefined();
    expect(item?.content.media_type).toBe("audio/wav");
    expect(Buffer.compare(item?.content.bytes ?? new Uint8Array(), encodeWav(tone(3, 44_100, 0.2)))).toBe(0);
    const report = JSON.stringify(reportOf(item?.report?.bytes ?? new Uint8Array()));
    expect(report).toContain("ev-1");
    expect(report).toContain("[Verse]");
    expect(report).toContain("30000");
    expect(titles(item?.report?.bytes ?? new Uint8Array())).toContain("SECTION:生成");
  });

  test("a voice clip records its speaker, voice and transcript; the model's own override reaches the platform", async () => {
    const seen: unknown[] = [];
    const { output } = await runJob(
      pixelBusGame,
      "pixel_bus.audio_generate",
      {
        type: "VOICE",
        prompt: "欢迎来到 Pixel Bus",
        name: "欢迎语",
        description: "开场欢迎语",
        speakers: [{ name: "小珠", voice: "Kore" }],
        language: "zh-CN",
        model: "gemini-3.8-flash-tts",
      },
      {
        stubs: {
          "audio.generate": (call) => {
            seen.push(call.params);
            return {
              result: { evidence_id: "ev-1", model: "gemini-3.8-flash-tts" },
              audio_evidence: [evidenceOf(tone(1, 24_000, 0.2))],
            };
          },
        },
      },
    );
    expect(seen[0]).toMatchObject({ model: "gemini-3.8-flash-tts", speakers: [{ name: "小珠", voice: "Kore" }] });
    expect(output?.items[0]?.attributes).toMatchObject({
      type: "VOICE",
      speaker: "小珠",
      voice: "Kore",
      language: "zh-CN",
      transcript: "欢迎来到 Pixel Bus",
      model: "gemini-3.8-flash-tts",
    });
    expect(Buffer.compare(output?.items[0]?.content.bytes ?? new Uint8Array(), encodeWav(tone(1, 24_000, 0.2)))).toBe(
      0,
    );
  });

  test("image references are read from the input role and handed over as digests", async () => {
    const seen: unknown[] = [];
    const picture: TestInputItem = {
      item_id: "ri-1",
      product: "reference_image",
      attributes: { production_usage: "production", name: "参考图" },
      content: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]),
      media_type: "image/png",
    };
    await runJob(
      pixelBusGame,
      "pixel_bus.audio_generate",
      { ...params, image_references: ["ri-1"] },
      {
        inputs: { image_references: [picture] },
        stubs: {
          "audio.generate": (call) => {
            seen.push(call.params);
            return {
              result: { evidence_id: "ev-1", model: "lyria-3.5" },
              audio_evidence: [evidenceOf(tone(2, 44_100, 0.2))],
            };
          },
        },
      },
    );
    expect(seen[0]).toMatchObject({
      image_references: [{ sha256: createHash("sha256").update(picture.content).digest("hex") }],
    });
  });

  test("a model that cannot take the request fails with AUDIO_MODEL_UNSUPPORTED before anything is submitted", async () => {
    await expect(
      runJob(
        pixelBusGame,
        "pixel_bus.audio_generate",
        { ...params, duration_ms: 500_000 },
        {
          audio_model_problems: () => ["模型最长 180000 毫秒"],
          ...succeeded(),
        },
      ),
    ).rejects.toMatchObject({ code: "AUDIO_MODEL_UNSUPPORTED" });
  });

  test("the child's failure is mapped: the model's own codes pass through, the stopper becomes AUDIO_PURCHASE_HALTED, the rest is not bought", async () => {
    const failing = (code: string) =>
      runJob(pixelBusGame, "pixel_bus.audio_generate", params, {
        stubs: { "audio.generate": () => ({ failed: code }) },
      });
    await expect(failing("AUDIO_PROMPT_TOO_LONG")).rejects.toMatchObject({ code: "AUDIO_PROMPT_TOO_LONG" });
    await expect(failing("COST_UNKNOWN")).rejects.toMatchObject({ code: "AUDIO_PURCHASE_HALTED" });
    await expect(failing("AUDIO_NO_OUTPUT")).rejects.toMatchObject({ code: "PIXEL_BUS_AUDIO_NOT_BOUGHT" });
  });

  test("the declared parameters are checked: name and description are required, the type is an enum", async () => {
    await expect(
      runJob(pixelBusGame, "pixel_bus.audio_generate", { type: "MUSIC", prompt: "x" }, succeeded()),
    ).rejects.toThrow();
    await expect(
      runJob(pixelBusGame, "pixel_bus.audio_generate", { ...params, type: "NOISE" }, succeeded()),
    ).rejects.toThrow();
  });
});
