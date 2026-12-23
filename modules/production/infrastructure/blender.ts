// Docker CLI 的附加流与容器生命周期分别管理。先创建确定身份，退出并清理后才交出产物。
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import type { ImageInspector } from "../domain/image-labels.ts";

const OUTPUT_MAX = 80 * 1024 * 1024;
const LOG_MAX = 256 * 1024;
const CONTROL_MAX = 64 * 1024;
const CONTROL_MS = 10_000;
const EXECUTION_MS = 130_000;
let occupied = false;

type FailureCode =
  | "BLENDER_IMAGE_INVALID"
  | "BLENDER_BUSY"
  | "BLENDER_UNAVAILABLE"
  | "BLENDER_EXECUTION_FAILED"
  | "BLENDER_TIMEOUT"
  | "BLENDER_ABORTED"
  | "BLENDER_OUTPUT_LIMIT"
  | "BLENDER_CLEANUP_FAILED";
const messages: Record<FailureCode, string> = {
  BLENDER_IMAGE_INVALID: "Blender image must be a complete local image ID",
  BLENDER_BUSY: "Blender execution is busy",
  BLENDER_UNAVAILABLE: "Local Blender execution is unavailable",
  BLENDER_EXECUTION_FAILED: "Blender execution failed",
  BLENDER_TIMEOUT: "Blender execution timed out",
  BLENDER_ABORTED: "Blender execution was aborted",
  BLENDER_OUTPUT_LIMIT: "Blender output exceeded its limit",
  BLENDER_CLEANUP_FAILED: "Blender container termination could not be confirmed",
};
export class BlenderExecutionError extends Error {
  readonly code: FailureCode;
  constructor(code: FailureCode) {
    super(messages[code]);
    this.name = "BlenderExecutionError";
    this.code = code;
  }
}
const failure = (code: FailureCode) => new BlenderExecutionError(code);
// 不继承供应商密钥、远程 Docker 地址或调用方指定的 Docker 配置。
const environment = (): NodeJS.ProcessEnv => ({ PATH: process.env.PATH, HOME: homedir() });
interface CommandResult {
  code: number | null;
  stdout: Buffer;
  stderr: Buffer;
  uncertain: boolean;
}

/** 有界控制命令。失败诊断不跨越适配器，超时可能留下的创建请求必须保留占用。 */
function control(args: string[]): Promise<CommandResult> {
  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn("docker", args, { env: environment(), stdio: ["ignore", "pipe", "pipe"] });
    } catch {
      resolve({ code: null, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), uncertain: false });
      return;
    }
    const output: Buffer[] = [];
    const errors: Buffer[] = [];
    let size = 0;
    let logSize = 0;
    let failed = false;
    let settled = false;
    const finish = (code: number | null, uncertain: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code: failed ? null : code, stdout: Buffer.concat(output), stderr: Buffer.concat(errors), uncertain });
    };
    const timer = setTimeout(() => {
      failed = true;
      child.kill("SIGKILL");
      finish(null, true);
    }, CONTROL_MS);
    child.once("error", () => {
      failed = true;
      finish(null, false);
    });
    child.stdout?.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > CONTROL_MAX) {
        failed = true;
        child.kill("SIGKILL");
        finish(null, true);
      } else output.push(Buffer.from(chunk));
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      logSize += chunk.length;
      if (logSize > LOG_MAX) {
        failed = true;
        child.kill("SIGKILL");
        finish(null, true);
      } else errors.push(Buffer.from(chunk));
    });
    child.once("close", (code) => finish(code, false));
  });
}

async function terminate(host: string, name: string): Promise<void> {
  const removed = await control([host, "rm", "--force", name]);
  if (removed.code === 0 && !removed.uncertain) return;
  // --rm 可能已清除容器。列表成功且找不到该唯一名称才可证明已退出，不能靠任意非零退出码判断不存在。
  const checked = await control([
    host,
    "container",
    "ls",
    "--all",
    "--filter",
    `name=^/${name}$`,
    "--format",
    "{{.ID}}",
  ]);
  if (checked.code !== 0 || checked.uncertain || checked.stdout.toString("utf8").trim() !== "")
    throw failure("BLENDER_CLEANUP_FAILED");
}

/** 只读检查本机镜像标签，不拉取、不创建容器。 */
export const inspectImage: ImageInspector = async (imageId) => {
  if (!/^sha256:[a-f0-9]{64}$/.test(imageId)) throw failure("BLENDER_IMAGE_INVALID");
  const context = await control(["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"]);
  const address = context.stdout.toString("utf8").trim();
  if (context.code !== 0 || context.uncertain || !/^unix:\/\/\/[^\s\0]+$/.test(address))
    return { state: "unavailable" };
  const result = await control([
    `--host=${address}`,
    "image",
    "inspect",
    "--format",
    "{{json .Config.Labels}}",
    imageId,
  ]);
  if (result.uncertain) return { state: "unavailable" };
  if (result.code !== 0)
    return /no such image/i.test(result.stderr.toString("utf8")) ? { state: "missing" } : { state: "unavailable" };
  let labels: unknown;
  try {
    labels = JSON.parse(result.stdout.toString("utf8"));
  } catch {
    return { state: "unavailable" };
  }
  if (labels === null) return { state: "found", labels: {} };
  if (typeof labels !== "object" || Array.isArray(labels)) return { state: "unavailable" };
  return {
    state: "found",
    labels: Object.fromEntries(Object.entries(labels).filter((e): e is [string, string] => typeof e[1] === "string")),
  };
};

/** 每个进程至多一个容器。取消和失败后在 Docker 确认清理前不释放占用。 */
export async function runBlender(
  imageId: string,
  model: Uint8Array,
  recipe: Uint8Array,
  signal: AbortSignal,
): Promise<Uint8Array> {
  if (!/^sha256:[a-f0-9]{64}$/.test(imageId)) throw failure("BLENDER_IMAGE_INVALID");
  if (signal.aborted) throw failure("BLENDER_ABORTED");
  if (occupied) throw failure("BLENDER_BUSY");
  const name = `erp4-blender-${randomUUID()}`;
  const payload = Buffer.concat([recipe, Buffer.from("\n"), model]);
  occupied = true;
  let result: Uint8Array | null = null;
  let rejected = false;
  let rejectedWith: unknown;
  let host: string | undefined;
  let created = false;
  let uncertainCreation = false;
  let release = true;
  try {
    const context = await control(["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"]);
    const address = context.stdout.toString("utf8").trim();
    if (context.code !== 0 || context.uncertain || !/^unix:\/\/\/[^\s\0]+$/.test(address))
      throw failure("BLENDER_UNAVAILABLE");
    host = `--host=${address}`;
    if (signal.aborted) throw failure("BLENDER_ABORTED");
    const creation = await control([
      host,
      "create",
      "--pull=never",
      "--name",
      name,
      "--label",
      "erp4.blender=true",
      "--rm",
      "-i",
      "--network",
      "none",
      "--read-only",
      "--tmpfs",
      "/tmp:rw,noexec,nosuid,nodev,size=512m,mode=1777",
      "--user",
      "65534:65534",
      "--cap-drop",
      "ALL",
      "--security-opt",
      "no-new-privileges",
      "--cpus",
      "2",
      "--memory",
      "2g",
      "--memory-swap",
      "2g",
      "--pids-limit",
      "128",
      "--log-driver",
      "none",
      imageId,
    ]);
    created = true;
    uncertainCreation = creation.uncertain;
    if (creation.code !== 0 || !/^[a-f0-9]{64}\s*$/.test(creation.stdout.toString("utf8")))
      throw failure("BLENDER_UNAVAILABLE");
    if (signal.aborted) throw failure("BLENDER_ABORTED");
    result = await render(host, name, payload, signal);
  } catch (error) {
    rejected = true;
    rejectedWith = error;
  }
  if (host !== undefined && created) {
    try {
      await terminate(host, name);
      if (uncertainCreation) throw failure("BLENDER_CLEANUP_FAILED");
    } catch (error) {
      release = false;
      rejected = true;
      rejectedWith = error;
    }
  }
  // 若不能确认创建请求已完成或容器已退出，保持阻塞，需运维确认清理后重启 worker。
  if (release) occupied = false;
  if (rejected) throw rejectedWith;
  if (result === null) throw failure("BLENDER_EXECUTION_FAILED");
  return result;
}

function render(host: string, name: string, payload: Buffer, signal: AbortSignal): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn("docker", [host, "start", "--attach", "--interactive", name], {
        env: environment(),
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch {
      reject(failure("BLENDER_UNAVAILABLE"));
      return;
    }
    let reason: BlenderExecutionError | undefined;
    let stopping: Promise<void> | undefined;
    let closed = false;
    let joinTimer: ReturnType<typeof setTimeout> | undefined;
    let outputSize = 0;
    let logSize = 0;
    const output: Buffer[] = [];
    const stop = (code: FailureCode) => {
      reason ??= failure(code);
      // 终止容器会关闭 attach。显式观察终止失败，不能只结束附加流。
      stopping ??= terminate(host, name)
        .catch((error: unknown) => {
          reason = error as BlenderExecutionError;
        })
        .then(() => {
          if (closed) return;
          child.kill("SIGKILL");
          joinTimer = setTimeout(() => {
            clearTimeout(timer);
            signal.removeEventListener("abort", abort);
            reject(failure("BLENDER_CLEANUP_FAILED"));
          }, 2_000);
        });
    };
    const timer = setTimeout(() => stop("BLENDER_TIMEOUT"), EXECUTION_MS);
    const abort = () => stop("BLENDER_ABORTED");
    signal.addEventListener("abort", abort, { once: true });
    child.stdout?.on("data", (chunk: Buffer) => {
      outputSize += chunk.length;
      if (outputSize > OUTPUT_MAX) stop("BLENDER_OUTPUT_LIMIT");
      else if (reason === undefined) output.push(Buffer.from(chunk));
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      logSize += chunk.length;
      if (logSize > LOG_MAX) stop("BLENDER_OUTPUT_LIMIT");
    });
    child.stdin?.on("error", () => stop("BLENDER_EXECUTION_FAILED"));
    child.once("error", () => {
      reason ??= failure("BLENDER_UNAVAILABLE");
    });
    child.once("close", async (code) => {
      closed = true;
      clearTimeout(joinTimer);
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      await stopping;
      if (signal.aborted) reason ??= failure("BLENDER_ABORTED");
      if (reason !== undefined) reject(reason);
      else if (code !== 0 || outputSize === 0) reject(failure("BLENDER_EXECUTION_FAILED"));
      else resolve(Buffer.concat(output));
    });
    if (signal.aborted) abort();
    else child.stdin?.end(payload);
  });
}
