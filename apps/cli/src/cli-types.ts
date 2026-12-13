// 子命令的公共类型：Io 抽象、错误类型、命令描述（ADR-0038 §3）。
import type { ParseArgsOptionsConfig } from "node:util";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";

export interface Io {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
  /** `dev new-game` 写入的仓库根；默认是运行本 CLI 的检出目录。 */
  readonly repoRoot?: string;
  /** 标准输入是否接在终端上（`--body -` 在终端上会一直等待，直接拒绝）。 */
  readonly stdinIsTerminal: boolean;
  readonly readStdin: () => Promise<string>;
  readonly readFile: (path: string) => Promise<string>;
  /** 读二进制文件；`api --file` 上传用。 */
  readonly readBytes: (path: string) => Promise<Uint8Array>;
  /** 写二进制文件（父目录不存在时先建）；`image generate` 存原图用。 */
  readonly writeFile: (path: string, bytes: Uint8Array) => Promise<void>;
  /** 两次轮询之间的等待；测试注入伪造时钟，不按真实时间等。 */
  readonly sleep: (ms: number) => Promise<void>;
  /** 当前时间（毫秒）。 */
  readonly now: () => number;
  /** `erp4 mcp`：把 MCP 服务器接到标准输入输出，标准输入关闭后返回；测试注入内存传输。 */
  readonly serveMcp: (server: Server) => Promise<void>;
}

/** 退出码 2：用法错误或被拒绝。 */
export class UsageError extends Error {}

/** 退出码 1：步骤失败，如 api 不可达；消息是一行中文，不带堆栈。 */
export class Failure extends Error {}

export type OptionValue = string | boolean | (string | boolean)[] | undefined;

/** 一次已解析的调用：位置参数与本子命令选项表解析出的值。 */
export interface Call {
  readonly io: Io;
  readonly positionals: readonly string[];
  readonly values: Readonly<Record<string, OptionValue>>;
}

export interface Command {
  /** 命令名，一到两个词（`api`、`job wait`）；命令索引与分发共用。 */
  readonly name: string;
  /** `erp4 ` 之后的用法行。 */
  readonly usage: string;
  readonly summary: string;
  /** 帮助里补充的说明行。 */
  readonly details?: readonly string[];
  /** 本子命令自己的选项表（node:util parseArgs 的格式）。 */
  readonly options: ParseArgsOptionsConfig;
  readonly run: (call: Call) => Promise<number>;
}

export function flag(call: Call, name: string): boolean {
  return call.values[name] === true;
}

export function text(call: Call, name: string): string | undefined {
  const value = call.values[name];
  return typeof value === "string" ? value : undefined;
}

export function list(call: Call, name: string): string[] {
  const value = call.values[name];
  return Array.isArray(value) ? value.map(String) : [];
}

export function apiUrl(env: Io["env"]): string {
  const url = env.ERP4_API_URL;
  if (url === undefined || url === "") throw new UsageError("ERP4_API_URL 未设置（见 .env.example）");
  return url.replace(/\/+$/, "");
}
