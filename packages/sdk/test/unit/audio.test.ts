import { describe, expect, it } from "vitest";
import {
  AudioError,
  CANONICAL_SAMPLE_RATE,
  conformAudio,
  decodeAudio,
  encodeWav,
  integratedLoudness,
  loopCrossfade,
  measureAudio,
  normalizeAudio,
  type Pcm,
  resample,
  seam,
  sniffAudio,
  synthesize,
  trimPhrase,
  truePeak,
} from "../../src/audio/index.ts";

const RATE = CANONICAL_SAMPLE_RATE;

function sine(hz: number, seconds: number, amplitude: number, rate = RATE, phase = 0): Float32Array {
  return Float32Array.from(
    { length: Math.round(seconds * rate) },
    (_, i) => amplitude * Math.sin((2 * Math.PI * hz * i) / rate + phase),
  );
}

const mono = (channel: Float32Array, rate = RATE): Pcm => ({ sampleRate: rate, channels: [channel] });

const options = {
  channels: 1 as const,
  target_lufs: -16,
  true_peak_ceiling_db: -1,
  max_limiter_gain_db: 8,
  max_head_silence_ms: 10,
  max_tail_silence_ms: 50,
  max_duration_ms: 10_000,
};

describe("sniffAudio", () => {
  it("recognises WAV, OGG and MP3 headers and rejects others", () => {
    expect(sniffAudio(encodeWav(mono(sine(440, 0.01, 0.5))))).toBe("WAV");
    expect(sniffAudio(new TextEncoder().encode("OggS\0\0\0\0"))).toBe("OGG");
    expect(sniffAudio(new TextEncoder().encode("ID3\u0004"))).toBe("MP3");
    expect(sniffAudio(Uint8Array.of(0xff, 0xfb, 0x90, 0x00))).toBe("MP3");
    expect(sniffAudio(new TextEncoder().encode("\x89PNG"))).toBeNull();
  });
});

describe("decodeAudio", () => {
  it("decodes WAV and fails loudly on unknown or broken input", async () => {
    const decoded = await decodeAudio(encodeWav(mono(sine(440, 0.1, 0.5))));
    expect(decoded.format).toBe("WAV");
    expect(decoded.pcm.channels[0]?.length).toBe(4800);
    await expect(decodeAudio(Uint8Array.of(1, 2, 3, 4))).rejects.toMatchObject({ code: "AUDIO_UNSUPPORTED" });
    await expect(decodeAudio(Uint8Array.of(0xff, 0xfb, 0x90, 0x00, 1, 2, 3, 4, 5, 6))).rejects.toMatchObject({
      code: "AUDIO_DECODE",
    });
  });
});

describe("resample", () => {
  it("keeps frequency and level from 44.1 kHz to 48 kHz, deterministically", () => {
    const input = mono(sine(1000, 1, 0.5, 44_100), 44_100);
    const out = resample(input, RATE);
    const channel = out.channels[0] as Float32Array;
    expect(channel.length).toBe(48_000);
    let crossings = 0;
    for (let i = 1000; i < 47_000; i += 1)
      if ((channel[i - 1] as number) < 0 && (channel[i] as number) >= 0) crossings += 1;
    expect(Math.abs(crossings - 1000 * (46_000 / 48_000))).toBeLessThanOrEqual(1);
    const peak = Math.max(...channel.slice(1000, 47_000).map(Math.abs));
    expect(Math.abs(peak - 0.5)).toBeLessThan(0.01);
    expect(resample(input, RATE).channels[0]).toEqual(channel);
  });
});

describe("loudness", () => {
  it("reads a 1 kHz sine at -20 dBFS (mono) as about -23 LUFS, as BS.1770 defines", () => {
    expect(integratedLoudness(mono(sine(1000, 2, 0.1)))).toBeCloseTo(-23.01, 1);
  });

  it("pads sounds shorter than 400 ms and reports silence as -Infinity", () => {
    expect(Number.isFinite(integratedLoudness(mono(sine(1000, 0.05, 0.5))))).toBe(true);
    expect(integratedLoudness(mono(new Float32Array(48_000)))).toBe(Number.NEGATIVE_INFINITY);
  });

  it("finds inter-sample peaks above the sample peak", () => {
    const signal = sine(12_000, 0.1, 1, RATE, Math.PI / 4);
    const samplePeak = 20 * Math.log10(Math.max(...signal.map(Math.abs)));
    expect(samplePeak).toBeLessThan(-2.9);
    expect(truePeak(mono(signal))).toBeGreaterThan(samplePeak + 2);
  });
});

describe("conformAudio", () => {
  it("reaches the loudness target under the true-peak ceiling, downmixed and trimmed", () => {
    const tone = sine(440, 1, 0.05);
    const padded = new Float32Array(RATE * 2);
    padded.set(tone, RATE / 2);
    const { pcm, readings } = conformAudio(
      {
        sampleRate: 44_100,
        channels: [
          resample(mono(padded), 44_100).channels[0] as Float32Array,
          resample(mono(padded), 44_100).channels[0] as Float32Array,
        ],
      },
      options,
    );
    expect(pcm.sampleRate).toBe(RATE);
    expect(pcm.channels.length).toBe(1);
    expect(Math.abs(integratedLoudness(pcm) + 16)).toBeLessThan(0.5);
    expect(truePeak(pcm)).toBeLessThanOrEqual(-1 + 1e-6);
    expect(readings.trimmed_head_ms).toBeGreaterThan(400);
    expect(readings.trimmed_tail_ms).toBeGreaterThan(400);
  });

  it("uses the limiter for transient sounds and keeps the ceiling", () => {
    const click = new Float32Array(RATE / 5);
    for (let i = 0; i < 200; i += 1) click[i] = Math.sin(i / 3) * Math.exp(-i / 40);
    const { pcm, readings } = conformAudio(mono(click), options);
    expect(readings.limiter_gain_db).toBeGreaterThan(0);
    expect(readings.limiter_gain_db).toBeLessThanOrEqual(8);
    expect(truePeak(pcm)).toBeLessThanOrEqual(-1 + 1e-6);
  });

  it("truncates over-long audio and rejects silence", () => {
    const { pcm, readings } = conformAudio(mono(sine(440, 3, 0.3)), { ...options, max_duration_ms: 1000 });
    expect(pcm.channels[0]?.length).toBeLessThanOrEqual(RATE);
    expect(readings.truncated_ms).toBeGreaterThan(1900);
    expect(() => conformAudio(mono(new Float32Array(RATE)), options)).toThrow(AudioError);
  });

  it("decodes and conforms in one step, deterministically", async () => {
    const bytes = encodeWav(mono(sine(330, 0.5, 0.2, 44_100), 44_100));
    const a = await normalizeAudio(bytes, options);
    const b = await normalizeAudio(bytes, options);
    expect(a.format).toBe("WAV");
    expect(encodeWav(a.pcm)).toEqual(encodeWav(b.pcm));
  });
});

describe("measureAudio", () => {
  it("reads canonical WAV and refuses other formats or silence", () => {
    const readings = measureAudio(encodeWav(mono(sine(440, 0.5, 0.25))));
    expect(readings.channels).toBe(1);
    expect(readings.duration_ms).toBe(500);
    expect(readings.waveform).toHaveLength(96);
    expect(readings.waveform.every((v) => v >= 0 && v <= 1)).toBe(true);
    expect(() => measureAudio(encodeWav(mono(sine(440, 0.5, 0.25, 44_100), 44_100)))).toThrow(/canonical/);
    expect(() => measureAudio(encodeWav(mono(new Float32Array(RATE))))).toThrow(/silent/);
  });
});

describe("trimPhrase and loopCrossfade", () => {
  it("cuts inside 0.7–1.0 of the target length and fades to zero", () => {
    const signal = sine(220, 5, 0.5);
    for (let i = Math.round(2.6 * RATE); i < Math.round(2.65 * RATE); i += 1) signal[i] = 0;
    const { pcm, readings } = trimPhrase(mono(signal), { start_ms: 0, length_ms: 3000, fade_ms: 300 });
    expect(readings.cut_ms).toBeGreaterThanOrEqual(2100);
    expect(readings.cut_ms).toBeLessThanOrEqual(3000);
    expect(Math.abs(readings.cut_ms - 2625)).toBeLessThan(30);
    const channel = pcm.channels[0] as Float32Array;
    expect(Math.abs(channel[channel.length - 1] as number)).toBeLessThan(1e-3);
  });

  it("joins the tail into the head so the loop seam closes", () => {
    const ramp = Float32Array.from({ length: RATE * 2 }, (_, i) => 0.5 * Math.sin(i / 50) + (i / (RATE * 2)) * 0.4);
    const before = seam(mono(ramp));
    const { pcm, readings } = loopCrossfade(mono(ramp), 200);
    expect(pcm.channels[0]?.length).toBe(RATE * 2 - RATE / 5);
    expect(readings.seam_jump_after).toBeLessThan(before.jump);
  });
});

describe("synthesize", () => {
  it("is deterministic for the same recipe", () => {
    const recipe = {
      duration_seconds: 0.3,
      seed: 7,
      layers: [
        { source: "noise" as const, duration_seconds: 0.2 },
        { source: "sine" as const, frequency_hz: 660 },
      ],
    };
    expect(encodeWav(synthesize(recipe))).toEqual(encodeWav(synthesize(recipe)));
  });
});
