// `erp4 audio`（ADR-0038 §3）：每个子命令在临时目录里对合成音频跑一遍，查文件与输出；错误的退出码与英文消息。
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeWav, encodeWav, measureAudio, type Pcm } from "@erp4/sdk/audio";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { AUDIO_COMMANDS } from "../../src/audio/commands.ts";
import { run } from "../../src/main.ts";
import { io } from "./io.ts";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "erp4-audio-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** 44.1 kHz 双声道正弦，`seconds` 秒。 */
function tone(seconds: number, amplitude = 0.1): Pcm {
  const rate = 44_100;
  const left = Float32Array.from(
    { length: Math.round(seconds * rate) },
    (_, i) => amplitude * Math.sin((2 * Math.PI * 440 * i) / rate),
  );
  return { sampleRate: rate, channels: [left, left.slice()] };
}

async function put(name: string, pcm: Pcm): Promise<string> {
  const path = join(dir, name);
  await writeFile(path, encodeWav(pcm));
  return path;
}

async function erp4(...argv: string[]) {
  const t = io();
  const code = await run(argv, t.value);
  return { code, out: t.out.join("\n"), err: t.err.join("\n") };
}

test("erp4 audio --help lists every audio subcommand", async () => {
  const { code, out } = await erp4("audio", "--help");
  expect(code).toBe(0);
  for (const command of AUDIO_COMMANDS) expect(out).toContain(`erp4 ${command.usage}`);
});

describe("subcommands", () => {
  test("normalize writes a canonical WAV at the target (mono, 48 kHz) and prints the readings", async () => {
    const input = await put("in.wav", tone(1));
    const out = join(dir, "out.wav");
    const { code, out: printed } = await erp4(
      "audio",
      "normalize",
      input,
      "--out",
      out,
      "--channels",
      "1",
      "--lufs=-14",
      "--json",
    );
    expect(code).toBe(0);
    const bytes = new Uint8Array(await readFile(out));
    const readings = measureAudio(bytes);
    expect(readings.channels).toBe(1);
    expect(readings.true_peak_db).toBeLessThanOrEqual(-1);
    expect(JSON.parse(printed).format).toBe("WAV");
  });

  test("trim cuts a phrase and loop shortens by the crossfade", async () => {
    const input = await put("in.wav", tone(3));
    const cut = join(dir, "cut.wav");
    expect((await erp4("audio", "trim", input, "--start", "200", "--length", "1000", "--out", cut)).code).toBe(0);
    const pcm = decodeWav(new Uint8Array(await readFile(cut)));
    expect((pcm.channels[0]?.length ?? 0) / pcm.sampleRate).toBeLessThanOrEqual(1);
    const looped = join(dir, "loop.wav");
    expect((await erp4("audio", "loop", input, "--crossfade", "500", "--out", looped)).code).toBe(0);
    const result = decodeWav(new Uint8Array(await readFile(looped)));
    expect(result.channels[0]?.length).toBe(Math.round(3 * 44_100) - Math.round(0.5 * 44_100));
  });

  test("measure prints one object for one file and an array for several", async () => {
    const canonical = { ...tone(1), sampleRate: 48_000 };
    const a = await put("a.wav", canonical);
    const b = await put("b.wav", canonical);
    const one = JSON.parse((await erp4("audio", "measure", a)).out);
    expect(one.file).toBe(a);
    expect(one.waveform).toHaveLength(96);
    expect(JSON.parse((await erp4("audio", "measure", a, b)).out)).toHaveLength(2);
  });

  test("synth renders a recipe file deterministically", async () => {
    const recipe = join(dir, "r.json");
    await writeFile(
      recipe,
      JSON.stringify({ duration_seconds: 0.3, layers: [{ source: "sine", decay_seconds: 0.2 }] }),
    );
    const [a, b] = [join(dir, "a.wav"), join(dir, "b.wav")];
    expect((await erp4("audio", "synth", recipe, "--out", a)).code).toBe(0);
    expect((await erp4("audio", "synth", recipe, "--out", b)).code).toBe(0);
    expect(await readFile(a)).toEqual(await readFile(b));
  });
});

describe("errors", () => {
  test("usage errors exit 2", async () => {
    const input = await put("in.wav", tone(1));
    expect((await erp4("audio", "normalize", input, "--out", join(dir, "o.wav"))).code).toBe(2);
    const bad = await erp4("audio", "normalize", input, "--out", join(dir, "o.wav"), "--channels", "3", "--lufs=-14");
    expect([bad.code, bad.err]).toEqual([2, expect.stringContaining("--channels")]);
    expect((await erp4("audio", "measure")).code).toBe(2);
  });

  test("a missing file, a non-audio file, a non-canonical WAV and an impossible crossfade exit 1 with one English line", async () => {
    const missing = await erp4("audio", "measure", join(dir, "nope.wav"));
    expect([missing.code, missing.err]).toEqual([1, expect.stringContaining("cannot read")]);
    const text = join(dir, "t.wav");
    await writeFile(text, "not audio");
    const notAudio = await erp4(
      "audio",
      "normalize",
      text,
      "--out",
      join(dir, "o.wav"),
      "--channels",
      "1",
      "--lufs=-14",
    );
    expect([notAudio.code, notAudio.err]).toEqual([1, expect.stringContaining("AUDIO_UNSUPPORTED")]);
    const input = await put("in.wav", tone(1));
    const notCanonical = await erp4("audio", "measure", input);
    expect([notCanonical.code, notCanonical.err]).toEqual([1, expect.stringContaining("AUDIO_UNSUPPORTED")]);
    const loop = await erp4("audio", "loop", input, "--crossfade", "50000", "--out", join(dir, "l.wav"));
    expect([loop.code, loop.err]).toEqual([1, expect.stringContaining("loop failed")]);
  });
});
