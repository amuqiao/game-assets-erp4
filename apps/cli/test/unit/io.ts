// 测试用的 Io：输出收集在数组里，时钟是伪造的（sleep 只推进时钟，不真等）。
import type { Io } from "../../src/main.ts";

export const API = "http://127.0.0.1:5999";

export interface TestIo {
  readonly value: Io;
  readonly out: string[];
  /** `writeFile` 写下的文件。 */
  readonly written: Map<string, Uint8Array>;
  readonly err: string[];
  /** 伪造时钟当前的毫秒数。 */
  readonly clock: { now: number };
}

export interface IoOptions {
  readonly env?: Record<string, string>;
  readonly repoRoot?: string;
  readonly stdin?: string;
  readonly stdinIsTerminal?: boolean;
  readonly files?: Record<string, string>;
  /** `readBytes` 读到的二进制文件。 */
  readonly binaries?: Record<string, Uint8Array>;
}

export function io(options: IoOptions = {}): TestIo {
  const out: string[] = [];
  const err: string[] = [];
  const clock = { now: 0 };
  const written = new Map<string, Uint8Array>();
  const value: Io = {
    env: options.env ?? { ERP4_API_URL: API },
    out: (text) => out.push(text),
    err: (text) => err.push(text),
    ...(options.repoRoot === undefined ? {} : { repoRoot: options.repoRoot }),
    stdinIsTerminal: options.stdinIsTerminal ?? false,
    readStdin: async () => options.stdin ?? "",
    readFile: async (path) => {
      const content = options.files?.[path];
      if (content === undefined) throw new Error(`ENOENT: ${path}`);
      return content;
    },
    readBytes: async (path) => {
      const content = options.binaries?.[path];
      if (content === undefined) throw new Error(`ENOENT: ${path}`);
      return content;
    },
    writeFile: async (path, bytes) => {
      written.set(path, bytes);
    },
    sleep: async (ms) => {
      clock.now += ms;
    },
    now: () => clock.now,
    serveMcp: async (server) => {
      // 测试直接用内存传输连 `mcpServer`（mcp.test.ts）；经 `run` 起服务时立即关闭，命令照常返回。
      await server.close();
    },
  };
  return { value, out, err, clock, written };
}
