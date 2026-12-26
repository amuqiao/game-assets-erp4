#!/usr/bin/env node
// erp4 CLI（ADR-0038 §3）：业务命令只经 HTTP 调 api（例外：`dev new-game` 改仓库文件，`png` 处理本地 PNG，`audio` 下的文件工序处理本地音频）。`erp4 openapi` 打印合同（AI 助手借此发现接口），`erp4 api` 按合同调任意
// 接口，`erp4 mcp` 是把游戏工具交给 agent 的 stdio MCP 服务器，`erp4 job wait` 等 Job 到终态，`erp4 image generate` 按自定义提示词生图并取回原图，`erp4 status` 是就绪口径的唯一实现。每个请求带 `X-Request-Id`，写请求带
// `X-Client: CLI`（ADR-0039）。默认人读输出，`--json` 机读。
// 命令表 COMMANDS 同时用于分发、生成帮助与命令索引的一致性测试（ADR-0038 §5）；每个子命令自己声明选项表，
// 用 node:util 的 parseArgs 解析。退出码：0 完成，1 步骤失败，2 用法错误。
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { apiCommand, humanize, openapiCommand } from "./api-command.ts";
import { AUDIO_COMMANDS } from "./audio/commands.ts";
import { audioGenerateCommand } from "./audio-generate.ts";
import { WORKSPACE_COMMANDS } from "./audio-workspace.ts";
import { type Call, type Command, Failure, type Io, UsageError } from "./cli-types.ts";
import { devClearItemsCommand, devNewGameCommand, devSeedCommand } from "./dev-commands.ts";
import { machineProblem } from "./errors.ts";
import { GAMES_COMMANDS } from "./games-commands.ts";
import { imageGenerateCommand } from "./image-generate.ts";
import { jobWaitCommand } from "./job-wait.ts";
import { mcpCommand } from "./mcp.ts";
import { PNG_COMMANDS } from "./png/commands.ts";
import { exportSource, importOutput } from "./png/handoff.ts";
import { jobTrace, productionPlan } from "./production-flow.ts";
import { PRODUCTS_COMMANDS } from "./products-commands.ts";
import { statusCommand } from "./status.ts";

export type { Io } from "./cli-types.ts";
export { humanize };

const helpCommand: Command = {
  name: "help",
  usage: "help",
  summary: "显示本帮助",
  options: {},
  async run(call: Call) {
    call.io.out(generalHelp());
    return 0;
  },
};

/** 全部命令；命令索引 docs/guides/commands.md 与它逐名一致（测试守住）。 */
export const COMMANDS: readonly Command[] = [
  openapiCommand,
  apiCommand,
  jobWaitCommand,
  productionPlan,
  jobTrace,
  imageGenerateCommand,
  exportSource,
  importOutput,
  audioGenerateCommand,
  mcpCommand,
  statusCommand,
  devSeedCommand,
  devClearItemsCommand,
  devNewGameCommand,
  ...PRODUCTS_COMMANDS,
  ...GAMES_COMMANDS,
  ...PNG_COMMANDS,
  ...AUDIO_COMMANDS,
  ...WORKSPACE_COMMANDS,
  helpCommand,
];

function generalHelp(): string {
  const lines = COMMANDS.flatMap((c) => [`  erp4 ${c.usage}`, `      ${c.summary}`]);
  return [
    "用法：erp4 <命令> [选项]",
    "",
    ...lines,
    "",
    "任意位置的 -h / --help 显示该命令的帮助。api 地址取自环境变量 ERP4_API_URL（见 .env.example）。",
    "退出码：0 完成；1 步骤或检查失败（含 Job 失败、等待超时、api 不可达）；2 用法错误。",
  ].join("\n");
}

/** 命令组（`png`、`dev`、`job`）的帮助：列出组内子命令；不是命令组时为 undefined。 */
function groupHelp(word: string | undefined): string | undefined {
  const members = COMMANDS.filter((c) => c.name.startsWith(`${word} `));
  if (word === undefined || members.length === 0) return undefined;
  const lines = members.flatMap((c) => [`  erp4 ${c.usage}`, `      ${c.summary}`]);
  return [
    `用法：erp4 ${word} <子命令> [选项]`,
    "",
    ...lines,
    "",
    `erp4 ${word} <子命令> --help 显示该子命令的帮助。`,
  ].join("\n");
}

function commandHelp(command: Command): string {
  return [`用法：erp4 ${command.usage}`, command.summary, ...(command.details ?? []).map((line) => `  ${line}`)].join(
    "\n",
  );
}

/** 开头的非选项词定位命令：先试三词（`games retire plan`），再试两词（`job wait`），最后一词；返回命令与它占用的词数。 */
function locate(argv: readonly string[]): { command: Command; words: number } | undefined {
  const [first, second, third] = argv;
  if (first === undefined || first.startsWith("-")) return undefined;
  if (second !== undefined && third !== undefined && !second.startsWith("-") && !third.startsWith("-")) {
    const three = COMMANDS.find((c) => c.name === `${first} ${second} ${third}`);
    if (three !== undefined) return { command: three, words: 3 };
  }
  if (second !== undefined && !second.startsWith("-")) {
    const two = COMMANDS.find((c) => c.name === `${first} ${second}`);
    if (two !== undefined) return { command: two, words: 2 };
  }
  const one = COMMANDS.find((c) => c.name === first);
  return one === undefined ? undefined : { command: one, words: 1 };
}

/** parseArgs 的英文错误换成中文一行。 */
function usageErrorOf(error: unknown): UsageError {
  const code = (error as NodeJS.ErrnoException).code;
  const message = error instanceof Error ? error.message : String(error);
  const option = /'(-[^'\s]*)/.exec(message)?.[1] ?? "";
  if (code === "ERR_PARSE_ARGS_UNKNOWN_OPTION") return new UsageError(`未知选项 ${option}`);
  if (code === "ERR_PARSE_ARGS_INVALID_OPTION_VALUE") return new UsageError(`${option} 需要一个值`);
  return new UsageError(message);
}

/** 命令词不全或未知：给出可选子命令。 */
function unknownCommand(argv: readonly string[]): UsageError {
  const [first, second] = argv;
  if (first === undefined || first.startsWith("-")) return new UsageError("缺少命令（erp4 help 查看全部）");
  const subs = COMMANDS.filter((c) => c.name.startsWith(`${first} `)).map((c) => c.name.slice(first.length + 1));
  if (subs.length > 0)
    return new UsageError(
      second === undefined || second.startsWith("-")
        ? `${first} 需要子命令：${subs.join("、")}`
        : `未知子命令「${first} ${second}」（可选：${subs.join("、")}）`,
    );
  return new UsageError(`未知命令「${first}」`);
}

export async function run(argv: readonly string[], io: Io): Promise<number> {
  const machine =
    argv.includes("--json") &&
    (argv[0] === "api" ||
      WORKSPACE_COMMANDS.some((c) => c.name === argv.slice(0, 2).join(" ")) ||
      (argv[0] === "job" && argv[1] === "wait"));
  try {
    if (argv.length === 0) {
      io.err(generalHelp());
      return 2;
    }
    const found = locate(argv);
    if (argv.includes("-h") || argv.includes("--help")) {
      io.out(found === undefined ? (groupHelp(argv[0]) ?? generalHelp()) : commandHelp(found.command));
      return 0;
    }
    if (found === undefined) throw unknownCommand(argv);
    let parsed: ReturnType<typeof parseArgs>;
    try {
      parsed = parseArgs({
        args: argv.slice(found.words),
        options: found.command.options,
        allowPositionals: true,
        strict: true,
      });
    } catch (error) {
      throw usageErrorOf(error);
    }
    return await found.command.run({ io, positionals: parsed.positionals, values: parsed.values });
  } catch (error) {
    if (error instanceof UsageError) {
      io.err(machine ? JSON.stringify(machineProblem(error)) : error.message);
      return 2;
    }
    if (error instanceof Failure) {
      io.err(machine ? JSON.stringify(machineProblem(error)) : error.message);
      return 1;
    }
    throw error;
  }
}

/**
 * stdio 传输自己不监听标准输入结束：结束或关闭时关掉服务器，命令随之返回（ADR-0038 §3）。SDK 按需加载，
 * 其他命令不依赖它已安装。
 */
async function serveMcp(server: Server): Promise<void> {
  const closed = new Promise<void>((done) => {
    server.onclose = done;
  });
  const { StdioServerTransport } = await import("@modelcontextprotocol/sdk/server/stdio.js");
  await server.connect(new StdioServerTransport());
  const stop = () => void server.close();
  process.stdin.once("end", stop);
  process.stdin.once("close", stop);
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  await closed;
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

if (import.meta.main) {
  process.exitCode = await run(process.argv.slice(2), {
    env: process.env,
    out: (value) => process.stdout.write(`${value}\n`),
    err: (value) => process.stderr.write(`${value}\n`),
    stdinIsTerminal: process.stdin.isTTY === true,
    readStdin,
    readFile: (path) => readFile(path, "utf8"),
    readBytes: async (path) => new Uint8Array(await readFile(path)),
    writeFile: async (path, bytes) => {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, bytes);
    },
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    now: () => Date.now(),
    serveMcp,
  });
}
