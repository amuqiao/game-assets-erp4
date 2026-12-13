// 音频类产品（ERP4 ADR-0042 §1、§3、§7、§8、§12，M11 阶段 3a）：参考音频只按文件头认；音效与音乐的读数；本地合成与规整
// 两种 Job 的件、属性、报告与失败码；声音风格定版。规整令牌不在这里写死：断言不变量，需要固定参数的自己注入。
import { createHash } from "node:crypto";
import { REPORT_MEDIA_TYPE, ReportDocumentSchema } from "@erp4/sdk";
import { CANONICAL_SAMPLE_RATE, encodeWav, measureAudio, type Pcm, synthesize } from "@erp4/sdk/audio";
import { runJob, type TestInputItem } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { beadBus2Game } from "../../module.ts";
import {
  AUDIO_CATEGORIES,
  AUDIO_TOKENS,
  decodeSoundStyle,
  encodeSoundStyle,
  measureMusic,
  measureSfx,
  music,
  presetRecipe,
  readAudioCategories,
  readAudioTokens,
  readSfxPresets,
  referenceAudio,
  SFX_PRESETS,
  SOUND_STYLE_MEDIA_TYPE,
  sfx,
  validateReferenceAudio,
  validateSoundContent,
  validateSoundStyleContent,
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
    product: "reference_audio",
    attributes: { name: "导入的音频", description: "一段导入的测试音" },
    content,
    media_type: "audio/wav",
  };
};

describe("reference_audio", () => {
  test("is importable and only sniffed by header: WAV passes, text does not, a truncated WAV is left to the conform Job", () => {
    expect(referenceAudio.importable).toBe(true);
    expect(referenceAudio.measure_content).toBeUndefined();
    expect(validateReferenceAudio(encodeWav(tone(0.2)))).toEqual([]);
    expect(validateReferenceAudio(new TextEncoder().encode("not audio"))).toHaveLength(1);
    expect(validateReferenceAudio(encodeWav(tone(0.2)).subarray(0, 20))).toEqual([]);
  });
});

describe("sfx and music content", () => {
  test("a canonical WAV is measured; the readings fit the declared attributes", () => {
    const bytes = encodeWav(tone(1));
    expect(validateSoundContent(bytes)).toEqual([]);
    const readings = measureSfx(bytes);
    expect(Object.keys(readings).sort()).toEqual(
      sfx.attributes
        .filter((a) => a.source === "MEASURED")
        .map((a) => a.name)
        .sort(),
    );
    expect(Object.keys(measureMusic(bytes)).sort()).toEqual(
      music.attributes
        .filter((a) => a.source === "MEASURED")
        .map((a) => a.name)
        .sort(),
    );
    expect((readings.waveform as number[]).length).toBe(96);
    expect(sfx.media.waveform).toBe("waveform");
  });

  test("a WAV that is not 48 kHz, and silence, are content errors", () => {
    expect(validateSoundContent(encodeWav(tone(0.5, 44_100)))[0]).toMatch(/AUDIO_UNSUPPORTED/);
    const silent: Pcm = { sampleRate: CANONICAL_SAMPLE_RATE, channels: [new Float32Array(48_000)] };
    expect(validateSoundContent(encodeWav(silent))[0]).toMatch(/AUDIO_SILENT/);
  });
});

describe("sound style content", () => {
  const STYLE = { timbre: "木质、轻快", forbidden: "照搬旋律", prompt_prefix: "playful wooden toy sounds" };
  test("round-trips; extra or missing fields are refused", () => {
    expect(decodeSoundStyle(encodeSoundStyle(STYLE))).toEqual(STYLE);
    expect(validateSoundStyleContent(encodeSoundStyle(STYLE))).toEqual([]);
    expect(validateSoundStyleContent(new TextEncoder().encode(JSON.stringify({ ...STYLE, loudness: 1 })))).toHaveLength(
      1,
    );
    expect(validateSoundStyleContent(new TextEncoder().encode("{}"))).toHaveLength(1);
  });

  test("bead_bus2.sound_style_finalize: one item with the reference count, its content and a 定版 step", async () => {
    const refs: TestInputItem[] = [reference(tone(0.3)), { ...reference(tone(0.3)), item_id: "ra-2" }];
    const { output } = await runJob(
      beadBus2Game,
      "bead_bus2.sound_style_finalize",
      { name: "玩具声", label: "v1", references: ["ra-1", "ra-2"], ...STYLE },
      { inputs: { references: refs } },
    );
    const [item] = output?.items ?? [];
    expect(item?.attributes).toEqual({ name: "玩具声", label: "v1", reference_count: 2 });
    expect(item?.content.media_type).toBe(SOUND_STYLE_MEDIA_TYPE);
    expect(decodeSoundStyle(item?.content.bytes ?? new Uint8Array())).toEqual(STYLE);
    expect(titles(item?.report?.bytes ?? new Uint8Array())).toEqual(["TABLE", "SECTION:定版"]);
  });

  test("the sound style product keeps its references as propagated, restore-required sources", () => {
    const style = beadBus2Game.products.find((p) => p.id === "sound_style");
    expect(style?.sources?.[0]).toMatchObject({ role: "references", propagate: true, required_on_restore: true });
  });
});

describe("identity attributes (ADR-0042 §4)", () => {
  test("every audio product shows its description under the name, and music loops by its loopable flag", () => {
    for (const product of [referenceAudio, sfx, music]) {
      expect(product.title_attribute).toBe("name");
      expect(product.description_attribute).toBe("description");
      const byName = new Map(product.attributes.map((a) => [a.name, a]));
      expect(byName.get("name")).toMatchObject({ type: "STRING", required: true, source: "GIVEN" });
      expect(byName.get("description")).toMatchObject({ type: "STRING", required: true, source: "GIVEN" });
    }
    expect(music.media.loop).toBe("loopable");
    expect(sfx.media.loop).toBeUndefined();
    expect(music.attributes.find((a) => a.name === music.media.loop)).toMatchObject({ type: "BOOLEAN", key: true });
  });

  test("sfx and music have a required category enum from the data file; the reference has an optional origin", () => {
    const values = AUDIO_CATEGORIES.map((c) => c.key);
    for (const product of [sfx, music]) {
      const category = product.attributes.find((a) => a.name === "category");
      expect(category).toMatchObject({ type: "ENUM", required: true, source: "GIVEN", key: true });
      expect(category?.enum_values?.map((e) => e.value)).toEqual(values);
    }
    expect(referenceAudio.attributes.find((a) => a.name === "category")).toBeUndefined();
    expect(referenceAudio.attributes.find((a) => a.name === "origin")).toMatchObject({ required: false });
  });

  test("music alone has optional BPM and key; both appear in the key attributes", () => {
    for (const name of ["bpm", "musical_key"]) {
      expect(music.attributes.find((a) => a.name === name)).toMatchObject({
        required: false,
        source: "GIVEN",
        key: true,
      });
      expect(sfx.attributes.find((a) => a.name === name)).toBeUndefined();
    }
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

describe("bead_bus2.sfx_synthesize", () => {
  test("a preset gives a canonical mono WAV within the true-peak ceiling, with a 合成 and a 规整 step", async () => {
    const preset = SFX_PRESETS[0]?.name as string;
    const { output } = await runJob(beadBus2Game, "bead_bus2.sfx_synthesize", { target_slot: "sfx.board", preset });
    const [item] = output?.items ?? [];
    const chosen = SFX_PRESETS[0];
    expect(item?.attributes).toEqual({
      name: chosen?.title,
      description: chosen?.description,
      category: chosen?.category,
      target_slot: "sfx.board",
    });
    expect(item?.content.media_type).toBe("audio/wav");
    const readings = measureAudio(item?.content.bytes ?? new Uint8Array());
    expect(readings.channels).toBe(AUDIO_TOKENS.sfx.channels);
    expect(readings.true_peak_db).toBeLessThanOrEqual(AUDIO_TOKENS.sfx.true_peak_ceiling_db);
    expect(item?.report?.media_type).toBe(REPORT_MEDIA_TYPE);
    expect(titles(item?.report?.bytes ?? new Uint8Array())).toEqual(["TABLE", "SECTION:合成", "SECTION:规整"]);
  });

  test("the same params give the same bytes; a different seed with a noise preset differs", async () => {
    const hash = async (params: Record<string, unknown>) => {
      const { output } = await runJob(beadBus2Game, "bead_bus2.sfx_synthesize", params);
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
    const { output } = await runJob(beadBus2Game, "bead_bus2.sfx_synthesize", {
      target_slot: "sfx.r",
      recipe,
      ...identity,
    });
    expect(output?.items).toHaveLength(1);
    expect(output?.items[0]?.attributes).toMatchObject(identity);
    await expect(runJob(beadBus2Game, "bead_bus2.sfx_synthesize", { target_slot: "sfx.r" })).rejects.toThrow();
    // 配方没有预设可继承，名称、描述与分类缺一不可。
    await expect(
      runJob(beadBus2Game, "bead_bus2.sfx_synthesize", { target_slot: "sfx.r", recipe, name: "测试音" }),
    ).rejects.toThrow();
    await expect(
      runJob(beadBus2Game, "bead_bus2.sfx_synthesize", {
        target_slot: "sfx.r",
        recipe,
        ...identity,
        preset: SFX_PRESETS[0]?.name,
      }),
    ).rejects.toThrow();
  });
});

describe("bead_bus2.sfx_conform and music_conform", () => {
  const run = (type: string, pcm: Pcm, extra: Record<string, unknown> = {}) =>
    runJob(
      beadBus2Game,
      type,
      { target_slot: "sfx.in", category: "toys", derived_from_reference_audio: ["ra-1"], ...extra },
      { inputs: { derived_from_reference_audio: [reference(pcm)] } },
    );

  test("a 44.1 kHz stereo reference becomes a canonical mono sfx; the report records the source format and rates", async () => {
    const { output } = await run("bead_bus2.sfx_conform", tone(0.8, 44_100, 0.1));
    const [item] = output?.items ?? [];
    const readings = measureAudio(item?.content.bytes ?? new Uint8Array());
    expect(readings.channels).toBe(AUDIO_TOKENS.sfx.channels);
    expect(readings.true_peak_db).toBeLessThanOrEqual(AUDIO_TOKENS.sfx.true_peak_ceiling_db);
    expect(titles(item?.report?.bytes ?? new Uint8Array())).toEqual(["TABLE", "SECTION:来源", "SECTION:规整"]);
    const text = JSON.stringify(reportOf(item?.report?.bytes ?? new Uint8Array()));
    expect(text).toContain("WAV");
    expect(text).toContain("44100");
  });

  test("name and description are inherited from the reference unless given; the category is required", async () => {
    const inherited = await run("bead_bus2.sfx_conform", tone(0.5));
    expect(inherited.output?.items[0]?.attributes).toMatchObject({
      name: "导入的音频",
      description: "一段导入的测试音",
      category: "toys",
    });
    const given = await run("bead_bus2.sfx_conform", tone(0.5), { name: "新名", description: "新描述" });
    expect(given.output?.items[0]?.attributes).toMatchObject({ name: "新名", description: "新描述" });
    await expect(
      runJob(
        beadBus2Game,
        "bead_bus2.sfx_conform",
        { target_slot: "sfx.in", derived_from_reference_audio: ["ra-1"] },
        { inputs: { derived_from_reference_audio: [reference(tone(0.5))] } },
      ),
    ).rejects.toThrow();
    await expect(run("bead_bus2.sfx_conform", tone(0.5), { category: "not_a_category" })).rejects.toThrow();
  });

  test("music takes optional BPM and key and stores them only when given", async () => {
    const plain = await run("bead_bus2.music_conform", tone(2), { category: "music" });
    expect(Object.keys(plain.output?.items[0]?.attributes ?? {})).not.toContain("bpm");
    const tagged = await run("bead_bus2.music_conform", tone(2), {
      category: "music",
      bpm: 120,
      musical_key: "C 大调",
    });
    expect(tagged.output?.items[0]?.attributes).toMatchObject({ bpm: 120, musical_key: "C 大调" });
  });

  test("trim shortens the sound and adds a 截取 step", async () => {
    const { output } = await run("bead_bus2.sfx_conform", tone(2), { trim: { start_ms: 100, length_ms: 500 } });
    const [item] = output?.items ?? [];
    const readings = measureAudio(item?.content.bytes ?? new Uint8Array());
    expect(readings.duration_ms).toBeLessThanOrEqual(500);
    expect(titles(item?.report?.bytes ?? new Uint8Array())).toContain("SECTION:截取");
  });

  test("music keeps stereo; a loop makes it loopable, shorter by the crossfade, with a 循环 step", async () => {
    const plain = await run("bead_bus2.music_conform", tone(4));
    const looped = await run("bead_bus2.music_conform", tone(4), { loop: { crossfade_ms: 500 } });
    const [a] = plain.output?.items ?? [];
    const [b] = looped.output?.items ?? [];
    expect(a?.attributes).toMatchObject({ loopable: false });
    expect(b?.attributes).toMatchObject({ loopable: true });
    const [ra, rb] = [a, b].map((i) => measureAudio(i?.content.bytes ?? new Uint8Array()));
    expect(ra?.channels).toBe(AUDIO_TOKENS.music.channels);
    expect((ra?.duration_ms ?? 0) - (rb?.duration_ms ?? 0)).toBeCloseTo(500, -1);
    expect(titles(b?.report?.bytes ?? new Uint8Array())).toContain("SECTION:循环");
  });

  test("failures carry declared codes: silence is AUDIO_SILENT, text is BEAD_BUS2_AUDIO_UNUSABLE, a bad range is BEAD_BUS2_AUDIO_RANGE", async () => {
    const silent: Pcm = { sampleRate: CANONICAL_SAMPLE_RATE, channels: [new Float32Array(24_000)] };
    await expect(run("bead_bus2.sfx_conform", silent)).rejects.toMatchObject({ code: "AUDIO_SILENT" });
    await expect(
      runJob(
        beadBus2Game,
        "bead_bus2.sfx_conform",
        { target_slot: "sfx.in", category: "toys", derived_from_reference_audio: ["ra-1"] },
        {
          inputs: {
            derived_from_reference_audio: [
              { ...reference(tone(0.2)), content: new TextEncoder().encode("not audio"), media_type: "audio/wav" },
            ],
          },
        },
      ),
    ).rejects.toMatchObject({ code: "BEAD_BUS2_AUDIO_UNUSABLE" });
    await expect(run("bead_bus2.music_conform", tone(1), { loop: { crossfade_ms: 20_000 } })).rejects.toMatchObject({
      code: "BEAD_BUS2_AUDIO_RANGE",
    });
  });
});
