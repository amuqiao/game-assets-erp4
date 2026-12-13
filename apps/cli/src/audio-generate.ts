// `erp4 audio generate <游戏>`（ADR-0038 §3、ADR-0042 §7）：提交平台的「自定义生成音频」`audio.custom`，等到终态，把这个
// Job 树下买到的每段音频（证据）下载到 `--out` 目录。与 `image generate` 同形：是「提交 → 等待 → 取回」的组合流程，不是某个
// 接口的薄包装（音频是二进制，`erp4 api` 按文本输出会把它写坏）。失败时也取回已买到的音频。参数的结构按合同在服务端校验，
// 模型是否支持某个参数由服务端按能力字典受理即拒；这里只把给了的参数原样发出。
import { join } from "node:path";
import type { components } from "@erp4/api-types";
import { apiUrl, type Call, type Command, flag, text, UsageError } from "./cli-types.ts";
import { download, request } from "./http.ts";
import { parseTimeout, summarize, waitTerminal } from "./job-wait.ts";

type Job = components["schemas"]["Job"];
type AudioEvidencePage = components["schemas"]["AudioEvidencePage"];

const USAGE =
  "audio generate <游戏> --type <SFX|MUSIC|VOICE> --prompt <文本|@文件> --out <目录> [--duration <毫秒>] [--lyrics <文本|@文件>] [--instrumental] [--sections <JSON|@文件>] [--bpm <整数>] [--key <调性>] [--vocals <文本>] [--speakers <JSON|@文件>] [--style <文本>] [--format MP3|WAV] [--model <模型>] [--count 1–4] [--timeout 秒] [--json]";

const EXTENSIONS: Readonly<Record<string, string>> = {
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/ogg": "ogg",
};

function required(call: Call, name: string): string {
  const value = text(call, name);
  if (value === undefined || value.trim() === "") throw new UsageError(`缺少 --${name}（用法：erp4 ${USAGE}）`);
  return value;
}

/** `@文件` 读文件（去掉首尾空白），否则原样。 */
async function textOf(call: Call, name: string, value: string): Promise<string> {
  if (!value.startsWith("@")) return value;
  try {
    return (await call.io.readFile(value.slice(1))).trim();
  } catch {
    throw new UsageError(`--${name} 读不到文件 ${value.slice(1)}`);
  }
}

function integer(call: Call, name: string): number | undefined {
  const value = text(call, name);
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) throw new UsageError(`--${name} 须是整数，收到「${value}」`);
  return parsed;
}

async function json(call: Call, name: string): Promise<unknown> {
  const value = text(call, name);
  if (value === undefined) return undefined;
  try {
    return JSON.parse(await textOf(call, name, value));
  } catch {
    throw new UsageError(`--${name} 不是合法的 JSON`);
  }
}

export const audioGenerateCommand: Command = {
  name: "audio generate",
  usage: USAGE,
  summary:
    "按自定义参数生成音频（audio.custom，真实供应商会花钱），等到终态并把音频下载到 --out；成功退出 0，失败退出 1",
  details: [
    "条数不填时由服务端取默认（1 条）；参数按合同在服务端校验，模型不支持的参数（类型、时长、歌词、说话人等）受理即拒，不会静默丢弃",
    "文件名 <job_id>-<序号>.<扩展名>；失败时也下载已买到的音频",
  ],
  options: {
    type: { type: "string" },
    prompt: { type: "string" },
    out: { type: "string" },
    duration: { type: "string" },
    lyrics: { type: "string" },
    instrumental: { type: "boolean" },
    sections: { type: "string" },
    bpm: { type: "string" },
    key: { type: "string" },
    vocals: { type: "string" },
    speakers: { type: "string" },
    style: { type: "string" },
    format: { type: "string" },
    model: { type: "string" },
    count: { type: "string" },
    timeout: { type: "string" },
    json: { type: "boolean" },
  },
  async run(call: Call) {
    const [game, ...extra] = call.positionals;
    if (game === undefined || extra.length > 0) throw new UsageError(`用法：erp4 ${USAGE}`);
    const { io } = call;
    const out = required(call, "out");
    const seconds = parseTimeout(text(call, "timeout"));
    const lyrics = text(call, "lyrics");
    const given = {
      duration_ms: integer(call, "duration"),
      lyrics: lyrics === undefined ? undefined : await textOf(call, "lyrics", lyrics),
      instrumental: flag(call, "instrumental") ? true : undefined,
      sections: await json(call, "sections"),
      bpm: integer(call, "bpm"),
      musical_key: text(call, "key"),
      vocals: text(call, "vocals"),
      speakers: await json(call, "speakers"),
      style: text(call, "style"),
      output_format: text(call, "format"),
      model: text(call, "model"),
      count: integer(call, "count"),
    };
    const params = {
      type: required(call, "type"),
      prompt: await textOf(call, "prompt", required(call, "prompt")),
      ...Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined)),
    };
    const base = `${apiUrl(io.env)}/api/games/${encodeURIComponent(game)}`;
    const submitted = (await request(io, "POST", `${base}/jobs`, {
      headers: { "Idempotency-Key": crypto.randomUUID() },
      body: { type: "audio.custom", params },
    })) as Job | undefined;
    if (submitted === undefined) return 1;
    const job = await waitTerminal(io, `${base}/jobs/${encodeURIComponent(submitted.id)}`, seconds);
    if (job === undefined) return 1;
    const page = (await request(
      io,
      "GET",
      `${base}/audio-evidence?root_job_id=${encodeURIComponent(job.id)}&page_size=50`,
    )) as AudioEvidencePage | undefined;
    if (page === undefined) return 1;
    // 按创建时间正序编号（接口固定倒序返回）。
    const evidence = [...page.items].reverse();
    const files: string[] = [];
    for (const [index, e] of evidence.entries()) {
      const bytes = await download(io, `${base}/audio-evidence/${encodeURIComponent(e.id)}/content`);
      if (bytes === undefined) return 1;
      const path = join(out, `${job.id}-${index + 1}.${EXTENSIONS[e.media_type] ?? "bin"}`);
      await io.writeFile(path, bytes);
      files.push(path);
    }
    const succeeded = job.state === "SUCCEEDED";
    const write = succeeded ? io.out : io.err;
    if (flag(call, "json")) write(JSON.stringify({ job, files }));
    else
      write(
        [...summarize(job), ...(files.length === 0 ? ["没有买到音频"] : files.map((f) => `音频：${f}`))].join("\n"),
      );
    return succeeded ? 0 : 1;
  },
};
