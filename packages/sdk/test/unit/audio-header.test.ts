// 音频文件头读取与 `measureAudioContent`（ADR-0042 §8）：测试件自己拼字节，不引入外部文件。
import { describe, expect, it } from "vitest";
import {
  AudioError,
  CANONICAL_SAMPLE_RATE,
  encodeWav,
  measureAudioContent,
  readAudioHeader,
} from "../../src/audio/index.ts";

const sine = (hz: number, seconds: number, rate: number) =>
  Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / rate));

/** MPEG1 Layer III、128 kbps、44.1 kHz、立体声：每帧 1152 样本、417 字节（无填充）。 */
const MP3_FRAME = (() => {
  const frame = new Uint8Array(417);
  frame.set([0xff, 0xfb, 0x90, 0x00]);
  return frame;
})();

const mp3 = (frames: number, prefix: Uint8Array = new Uint8Array(), suffix: Uint8Array = new Uint8Array()) => {
  const out = new Uint8Array(prefix.length + frames * MP3_FRAME.length + suffix.length);
  out.set(prefix);
  for (let i = 0; i < frames; i += 1) out.set(MP3_FRAME, prefix.length + i * MP3_FRAME.length);
  out.set(suffix, prefix.length + frames * MP3_FRAME.length);
  return out;
};

/** 一个 Ogg 页：granule、一个段。 */
function oggPage(flags: number, granule: bigint, body: Uint8Array): Uint8Array {
  const page = new Uint8Array(27 + 1 + body.length);
  const view = new DataView(page.buffer);
  page.set([0x4f, 0x67, 0x67, 0x53]);
  page[5] = flags;
  view.setBigInt64(6, granule, true);
  page[26] = 1;
  page[27] = body.length;
  page.set(body, 28);
  return page;
}

function vorbisIdentification(channels: number, rate: number): Uint8Array {
  const body = new Uint8Array(30);
  body.set([1, 0x76, 0x6f, 0x72, 0x62, 0x69, 0x73]);
  body[11] = channels;
  new DataView(body.buffer).setUint32(12, rate, true);
  return body;
}

const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

describe("readAudioHeader", () => {
  it("reads a canonical WAV: rate, channels, duration, canonical true", () => {
    const wav = encodeWav({ sampleRate: CANONICAL_SAMPLE_RATE, channels: [sine(440, 0.5, CANONICAL_SAMPLE_RATE)] });
    expect(readAudioHeader(wav)).toEqual({
      format: "WAV",
      sample_rate: CANONICAL_SAMPLE_RATE,
      channels: 1,
      duration_ms: 500,
      sample_frames: CANONICAL_SAMPLE_RATE / 2,
      canonical: true,
    });
  });

  it("calls any other WAV non-canonical (rate), without decoding it", () => {
    const wav = encodeWav({ sampleRate: 24_000, channels: [sine(440, 1, 24_000), sine(220, 1, 24_000)] });
    expect(readAudioHeader(wav)).toMatchObject({
      sample_rate: 24_000,
      channels: 2,
      duration_ms: 1000,
      canonical: false,
    });
  });

  it("scans MP3 frames: duration from the frame count, ID3v2 skipped, trailing junk ignored", () => {
    const id3 = new Uint8Array(10 + 20);
    id3.set([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 20]); // syncsafe size 20
    const header = readAudioHeader(mp3(100, id3, new TextEncoder().encode("TAG".padEnd(128, " "))));
    expect(header).toMatchObject({ format: "MP3", sample_rate: 44_100, channels: 2, canonical: false });
    expect(header.duration_ms).toBe(Math.round((100 * 1152 * 1000) / 44_100));
  });

  it("does not count the Xing/Info frame, and a stray sync byte inside a frame does not count either", () => {
    const info = new Uint8Array(417);
    info.set([0xff, 0xfb, 0x90, 0x00]);
    info.set(new TextEncoder().encode("Info"), 4 + 32);
    const stray = mp3(10);
    stray.set([0xff, 0xfb, 0x90, 0x00], 417 + 100); // looks like a header, but frames chain past it
    const withInfo = concat(info, stray);
    expect(readAudioHeader(withInfo).duration_ms).toBe(Math.round((10 * 1152 * 1000) / 44_100));
  });

  it("reads OGG Vorbis: rate and channels from the identification header, duration from the last granule", () => {
    const ogg = concat(
      oggPage(2, 0n, vorbisIdentification(2, 44_100)),
      oggPage(0, 22_050n, new Uint8Array(10)),
      oggPage(4, 44_100n, new Uint8Array(10)),
    );
    expect(readAudioHeader(ogg)).toEqual({
      format: "OGG",
      sample_rate: 44_100,
      channels: 2,
      duration_ms: 1000,
      sample_frames: 44_100,
      canonical: false,
    });
  });

  it("counts the sample frames of a WAV and of MP3 frames", () => {
    expect(
      readAudioHeader(encodeWav({ sampleRate: 24_000, channels: [sine(440, 1, 24_000), sine(220, 1, 24_000)] }))
        .sample_frames,
    ).toBe(24_000);
    expect(readAudioHeader(mp3(100)).sample_frames).toBe(100 * 1152);
  });

  it("refuses what it cannot read, with a code: unknown format, empty MP3, OGG that is not Vorbis, no granule", () => {
    const code = (bytes: Uint8Array) => {
      try {
        readAudioHeader(bytes);
      } catch (error) {
        return error instanceof AudioError ? error.code : String(error);
      }
      return "no error";
    };
    expect(code(new Uint8Array([1, 2, 3, 4]))).toBe("AUDIO_UNSUPPORTED");
    expect(code(new TextEncoder().encode("ID3\u0004\0\0\0\0\0\0"))).toBe("AUDIO_DECODE");
    expect(code(oggPage(2, 0n, new TextEncoder().encode("OpusHead\u0001\u0002")))).toBe("AUDIO_UNSUPPORTED");
    expect(code(oggPage(2, 0n, vorbisIdentification(2, 44_100)))).toBe("AUDIO_DECODE");
    expect(code(new TextEncoder().encode("RIFF\0\0\0\0WAVE"))).toBe("AUDIO_DECODE");
  });
});

describe("measureAudioContent", () => {
  it("gives a canonical WAV its listening readings, and a non-canonical file the header only", () => {
    const wav = encodeWav({ sampleRate: CANONICAL_SAMPLE_RATE, channels: [sine(440, 1, CANONICAL_SAMPLE_RATE)] });
    const canonical = measureAudioContent(wav);
    expect(canonical.canonical).toBe(true);
    expect(canonical.listening?.waveform).toHaveLength(96);
    expect(Number.isFinite(canonical.listening?.loudness_lufs)).toBe(true);
    expect(measureAudioContent(mp3(5))).toMatchObject({ format: "MP3", canonical: false, listening: null });
  });

  it("does not throw on a silent canonical WAV: it just has no listening readings", () => {
    const silent = encodeWav({
      sampleRate: CANONICAL_SAMPLE_RATE,
      channels: [new Float32Array(CANONICAL_SAMPLE_RATE)],
    });
    expect(measureAudioContent(silent)).toMatchObject({ canonical: true, duration_ms: 1000, listening: null });
  });
});
