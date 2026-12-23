// `erp4 audio <子命令>`（ADR-0038 §3）：本地音频工序，只调 `@erp4/sdk/audio`（与 Job 同一套实现），不调 api、不产件。
// 读写都是本地文件；错误消息为英文一行：用法错误退出 2，读写或工序失败退出 1。规整的目标与上限是游戏令牌，这里由命令行给。
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  AudioError,
  type ConformOptions,
  conformAudio,
  decodeAudio,
  encodeWav,
  loopCrossfade,
  measureAudio,
  type Pcm,
  synthesize,
  trimPhrase,
} from "@erp4/sdk/audio";
import { type Call, type Command, Failure, flag, text, UsageError } from "../cli-types.ts";

const required = (call: Call, name: string): string => {
  const value = text(call, name);
  if (value === undefined || value === "") throw new UsageError(`--${name} is required`);
  return value;
};

const inputs = (call: Call, min: number, max: number): string[] => {
  const files = [...call.positionals];
  if (files.length < min)
    throw new UsageError(min === 1 && max === 1 ? "one input file is required" : "input files are required");
  if (files.length > max)
    throw new UsageError(
      `expected ${max === 1 ? "one input file" : `at most ${max} input files`}, got ${files.length}`,
    );
  return files;
};

/** 命令行里的数：缺省用 `fallback`（没有缺省的用 `required`），范围外是用法错误。 */
function number(call: Call, name: string, range: readonly [number, number], fallback?: number): number {
  const raw = text(call, name);
  if (raw === undefined) {
    if (fallback === undefined) throw new UsageError(`--${name} is required`);
    return fallback;
  }
  const value = Number(raw);
  if (!(raw.trim() !== "" && value >= range[0] && value <= range[1]))
    throw new UsageError(`--${name} must be a number in ${range[0]}–${range[1]}, got "${raw}"`);
  return value;
}

async function readBytes(path: string): Promise<Uint8Array> {
  try {
    return await readFile(path);
  } catch (error) {
    throw new Failure(`cannot read ${path}: ${(error as NodeJS.ErrnoException).code ?? String(error)}`);
  }
}

async function save(path: string, content: Uint8Array): Promise<void> {
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  } catch (error) {
    throw new Failure(`cannot write ${path}: ${(error as NodeJS.ErrnoException).code ?? String(error)}`);
  }
}

async function load(path: string): Promise<{ format: string; pcm: Pcm }> {
  const bytes = await readBytes(path);
  return step(`decode ${path}`, () => decodeAudio(bytes));
}

/** 工序抛出的错误（解码失败、全静音、范围放不下）转成一行失败。 */
async function step<T>(what: string, run: () => Promise<T> | T): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof UsageError || error instanceof Failure) throw error;
    const code = error instanceof AudioError ? ` (${error.code})` : "";
    throw new Failure(`${what} failed${code}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function report(call: Call, human: string, json: unknown): number {
  call.io.out(flag(call, "json") ? JSON.stringify(json, null, 2) : human);
  return 0;
}

const json = { type: "boolean" } as const;
const str = { type: "string" } as const;

const normalize: Command = {
  name: "audio normalize",
  usage:
    "audio normalize <in> --out <out.wav> --channels 1|2 --lufs <n> [--true-peak <dBTP>] [--max-limiter-gain <dB>] [--max-head-silence <ms>] [--max-tail-silence <ms>] [--max-duration <ms>] [--json]",
  summary: "Decode WAV, MP3 or OGG and conform to a canonical 48 kHz 16-bit WAV at a target loudness",
  details: [
    "Negative values need the = form (--lufs=-14, --true-peak=-1): a bare -14 reads as an option.",
    "Defaults: true peak -1 dBTP, limiter gain up to 8 dB, no head or tail silence kept, at most 600000 ms.",
    "The targets are game tokens (pixel-bus: data/audio-conform.json); this command only tries them out.",
  ],
  options: {
    out: str,
    channels: str,
    lufs: str,
    "true-peak": str,
    "max-limiter-gain": str,
    "max-head-silence": str,
    "max-tail-silence": str,
    "max-duration": str,
    json,
  },
  async run(call) {
    const [input] = inputs(call, 1, 1) as [string];
    const out = required(call, "out");
    const channels = number(call, "channels", [1, 2]);
    if (channels !== 1 && channels !== 2) throw new UsageError(`--channels must be 1 or 2, got "${channels}"`);
    const options: ConformOptions = {
      channels,
      target_lufs: number(call, "lufs", [-40, 0]),
      true_peak_ceiling_db: number(call, "true-peak", [-20, 0], -1),
      max_limiter_gain_db: number(call, "max-limiter-gain", [0, 24], 8),
      max_head_silence_ms: number(call, "max-head-silence", [0, 5000], 0),
      max_tail_silence_ms: number(call, "max-tail-silence", [0, 5000], 0),
      max_duration_ms: number(call, "max-duration", [100, 3_600_000], 600_000),
    };
    const decoded = await load(input);
    const result = await step("normalize", () => conformAudio(decoded.pcm, options));
    const bytes = encodeWav(result.pcm);
    await save(out, bytes);
    const readings = await step("measure", () => measureAudio(bytes));
    return report(
      call,
      `${out}: ${decoded.format} → ${readings.duration_ms} ms, ${readings.channels} ch, ${readings.loudness_lufs} LUFS, ${readings.true_peak_db} dBTP, gain ${result.readings.gain_db} dB`,
      { format: decoded.format, conform: result.readings, readings },
    );
  },
};

const trim: Command = {
  name: "audio trim",
  usage: "audio trim <in> --start <ms> --length <ms> [--fade <ms>] --out <out.wav> [--json]",
  summary:
    "Cut a phrase: from --start, ending at the quietest 50 ms between 0.7 and 1.0 times --length, with a fade-out",
  options: { start: str, length: str, fade: str, out: str, json },
  async run(call) {
    const [input] = inputs(call, 1, 1) as [string];
    const out = required(call, "out");
    const options = {
      start_ms: number(call, "start", [0, 3_600_000]),
      length_ms: number(call, "length", [1, 3_600_000]),
      fade_ms: number(call, "fade", [0, 5000], 300),
    };
    const decoded = await load(input);
    const result = await step("trim", () => trimPhrase(decoded.pcm, options));
    await save(out, encodeWav(result.pcm));
    return report(call, `${out}: ${result.readings.start_ms}–${result.readings.cut_ms} ms`, result.readings);
  },
};

const loop: Command = {
  name: "audio loop",
  usage: "audio loop <in> --crossfade <ms> --out <out.wav> [--json]",
  summary: "Crossfade the tail into the head (equal power) so the ends join; the output is that much shorter",
  options: { crossfade: str, out: str, json },
  async run(call) {
    const [input] = inputs(call, 1, 1) as [string];
    const out = required(call, "out");
    const crossfade = number(call, "crossfade", [1, 60_000]);
    const decoded = await load(input);
    const result = await step("loop", () => loopCrossfade(decoded.pcm, crossfade));
    await save(out, encodeWav(result.pcm));
    return report(
      call,
      `${out}: seam jump ${result.readings.seam_jump_before} → ${result.readings.seam_jump_after}`,
      result.readings,
    );
  },
};

const measure: Command = {
  name: "audio measure",
  usage: "audio measure <in.wav>…",
  summary: "Print JSON readings of canonical WAVs: duration, channels, loudness, true peak, silences, seam, waveform",
  details: ["One file prints one object; several print an array of { file, … }."],
  options: {},
  async run(call) {
    const files = inputs(call, 1, 256);
    const results = [];
    for (const file of files) {
      const bytes = await readBytes(file);
      results.push({ file, ...(await step(`measure ${file}`, () => measureAudio(bytes))) });
    }
    call.io.out(JSON.stringify(files.length === 1 ? results[0] : results, null, 2));
    return 0;
  },
};

const synth: Command = {
  name: "audio synth",
  usage: "audio synth <recipe.json> --out <out.wav> [--json]",
  summary: "Synthesize a layered recipe (JSON file) into a 48 kHz stereo WAV, deterministic, not conformed",
  options: { out: str, json },
  async run(call) {
    const [input] = inputs(call, 1, 1) as [string];
    const out = required(call, "out");
    let recipe: unknown;
    try {
      recipe = JSON.parse(Buffer.from(await readBytes(input)).toString("utf8"));
    } catch (error) {
      if (error instanceof Failure) throw error;
      throw new Failure(`${input} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
    const pcm = await step("synth", () => synthesize(recipe as Parameters<typeof synthesize>[0]));
    const bytes = encodeWav(pcm);
    await save(out, bytes);
    return report(call, `${out}: ${(pcm.channels[0]?.length ?? 0) / pcm.sampleRate} s`, {
      duration_seconds: (pcm.channels[0]?.length ?? 0) / pcm.sampleRate,
    });
  },
};

/** `erp4 audio` 的全部子命令（顺序即帮助里的顺序）。 */
export const AUDIO_COMMANDS: readonly Command[] = [normalize, trim, loop, measure, synth];
