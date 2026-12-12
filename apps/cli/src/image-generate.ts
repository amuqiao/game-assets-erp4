// `erp4 image generate <游戏>`（ADR-0038 §3、ADR-0019 §1）：提交平台的「自定义生图」`images.custom`，等到终态，把这个
// Job 树下买到的每张原图（证据）下载到 `--out` 目录。是「提交 → 等待 → 取回」的组合流程，不是某个接口的薄包装：
// 原图是二进制，`erp4 api` 按文本输出会把它写坏。失败时也取回已买到的图（必需子 Job 有一张失败，本 Job 即失败）。
import { join } from "node:path";
import type { components } from "@erp4/api-types";
import { apiUrl, type Call, type Command, flag, text, UsageError } from "./cli-types.ts";
import { download, request } from "./http.ts";
import { parseTimeout, summarize, waitTerminal } from "./job-wait.ts";

type Job = components["schemas"]["Job"];
type EvidencePage = components["schemas"]["EvidencePage"];

const USAGE =
  "image generate <游戏> --prompt <文本|@文件> --size <1024x1024|1536x1024|1024x1536|1536x1536> --out <目录> [--quality low|medium|high] [--background auto|opaque|transparent] [--count 1–4] [--timeout 秒] [--json]";

const EXTENSIONS: Readonly<Record<string, string>> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

function required(call: Call, name: string): string {
  const value = text(call, name);
  if (value === undefined || value.trim() === "") throw new UsageError(`缺少 --${name}（用法：erp4 ${USAGE}）`);
  return value;
}

/** `--prompt @文件` 读文件（去掉首尾空白），否则原样。 */
async function promptOf(call: Call): Promise<string> {
  const value = required(call, "prompt");
  return value.startsWith("@") ? (await call.io.readFile(value.slice(1))).trim() : value;
}

function countOf(call: Call): number | undefined {
  const value = text(call, "count");
  if (value === undefined) return undefined;
  const count = Number(value);
  if (!Number.isInteger(count)) throw new UsageError(`--count 须是整数，收到「${value}」`);
  return count;
}

export const imageGenerateCommand: Command = {
  name: "image generate",
  usage: USAGE,
  summary:
    "按自定义提示词生图（images.custom，真实供应商会花钱），等到终态并把原图下载到 --out；成功退出 0，失败退出 1",
  details: [
    "张数、质量、背景不填时由服务端取默认（1 张、low、auto）；参数按合同在服务端校验",
    "文件名 <job_id>-<序号>.<扩展名>；失败时也下载已买到的图",
  ],
  options: {
    prompt: { type: "string" },
    size: { type: "string" },
    out: { type: "string" },
    quality: { type: "string" },
    background: { type: "string" },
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
    const quality = text(call, "quality");
    const background = text(call, "background");
    const count = countOf(call);
    const params = {
      prompt: await promptOf(call),
      size: required(call, "size"),
      ...(quality === undefined ? {} : { quality }),
      ...(background === undefined ? {} : { background }),
      ...(count === undefined ? {} : { count }),
    };
    const base = `${apiUrl(io.env)}/api/games/${encodeURIComponent(game)}`;
    const submitted = (await request(io, "POST", `${base}/jobs`, {
      headers: { "Idempotency-Key": crypto.randomUUID() },
      body: { type: "images.custom", params },
    })) as Job | undefined;
    if (submitted === undefined) return 1;
    const job = await waitTerminal(io, `${base}/jobs/${encodeURIComponent(submitted.id)}`, seconds);
    if (job === undefined) return 1;
    const page = (await request(
      io,
      "GET",
      `${base}/image-evidence?root_job_id=${encodeURIComponent(job.id)}&page_size=50`,
    )) as EvidencePage | undefined;
    if (page === undefined) return 1;
    // 按创建时间正序编号（接口固定倒序返回）。
    const evidence = [...page.items].reverse();
    const files: string[] = [];
    for (const [index, e] of evidence.entries()) {
      const bytes = await download(io, `${base}/image-evidence/${encodeURIComponent(e.id)}/content`);
      if (bytes === undefined) return 1;
      const path = join(out, `${job.id}-${index + 1}.${EXTENSIONS[e.media_type] ?? "bin"}`);
      await io.writeFile(path, bytes);
      files.push(path);
    }
    const succeeded = job.state === "SUCCEEDED";
    const write = succeeded ? io.out : io.err;
    if (flag(call, "json")) write(JSON.stringify({ job, files }));
    else
      write([...summarize(job), ...(files.length === 0 ? ["没有买到图"] : files.map((f) => `原图：${f}`))].join("\n"));
    return succeeded ? 0 : 1;
  },
};
