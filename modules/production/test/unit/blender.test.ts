// 用受控子进程检查取消、退出与输出的接缝，不调用本机 Docker。
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const fake = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock("node:child_process", () => ({ spawn: fake.spawn }));

import { runBlender } from "../../infrastructure/blender.ts";

const image = `sha256:${"a".repeat(64)}`;
const model = new Uint8Array([1, 2, 3]);
const recipe = new TextEncoder().encode('{"width":1}');
const png = Buffer.from([137, 80, 78, 71]);
class Process extends EventEmitter {
  stdin = new PassThrough();
  stdout = new PassThrough();
  stderr = new PassThrough();
  kill = vi.fn(() => {
    queueMicrotask(() => this.close(137));
    return true;
  });
  close(code = 0) {
    this.emit("close", code, null);
  }
}
const calls: { args: string[]; options: { env: Record<string, string> }; child: Process }[] = [];
let start: ((child: Process) => void) | undefined;
let create: ((child: Process) => void) | undefined;
let remove: ((child: Process) => void) | undefined;
let list: ((child: Process) => void) | undefined;
function launch() {
  return runBlender(image, model, recipe, new AbortController().signal);
}
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
beforeEach(() => {
  fake.spawn.mockReset();
  calls.length = 0;
  start = undefined;
  create = undefined;
  remove = undefined;
  list = undefined;
  fake.spawn.mockImplementation((_command: string, args: string[], options: { env: Record<string, string> }) => {
    const child = new Process();
    calls.push({ args, options, child });
    queueMicrotask(() => {
      if (args.includes("context")) {
        child.stdout.write("unix:///tmp/docker.sock\n");
        child.close();
      } else if (args.includes("create")) {
        if (create) create(child);
        else {
          child.stdout.write(`${"b".repeat(64)}\n`);
          child.close();
        }
      } else if (args.includes("start")) {
        if (start) start(child);
        else {
          child.stdout.write(png);
          child.close();
        }
      } else if (args.includes("rm")) {
        if (remove) remove(child);
        else child.close();
      } else if (args.includes("ls")) {
        if (list) list(child);
        else child.close();
      } else if (args.includes("inspect")) {
        child.stderr.write("No such container");
        child.close(1);
      } else throw Error(`unexpected call ${args}`);
    });
    return child;
  });
});
afterEach(() => {
  vi.useRealTimers();
});

test("uses only a pinned local image and seals stdout after complete exit", async () => {
  expect(await launch()).toEqual(png);
  const creation = calls.find((c) => c.args.includes("create"));
  expect(creation?.args).toEqual(
    expect.arrayContaining(["--pull=never", "--network", "none", "--read-only", "--cap-drop", "ALL", image]),
  );
  expect(creation?.args).toContain("--host=unix:///tmp/docker.sock");
  const exec = calls.find((c) => c.args.includes("start"));
  expect(exec?.child.stdin.read()).toEqual(Buffer.concat([recipe, Buffer.from("\n"), model]));
  expect(Object.keys(exec?.options.env ?? {})).toEqual(expect.arrayContaining(["PATH", "HOME"]));
  expect(exec?.options.env).not.toHaveProperty("DOCKER_HOST");
  expect(calls.some((c) => c.args.includes("rm"))).toBe(true);
});

test("refuses mutable image tags and cancellation before any subprocess", async () => {
  await expect(runBlender("renderer:latest", model, recipe, new AbortController().signal)).rejects.toMatchObject({
    code: "BLENDER_IMAGE_INVALID",
  });
  const abort = new AbortController();
  abort.abort();
  await expect(runBlender(image, model, recipe, abort.signal)).rejects.toMatchObject({ code: "BLENDER_ABORTED" });
  expect(fake.spawn).not.toHaveBeenCalled();
});

test("does not resolve until the process closes, and rejects concurrent work", async () => {
  let rendering: Process | undefined;
  start = (child) => {
    rendering = child;
    child.stdout.write(png);
  };
  const running = launch();
  await flush();
  await expect(launch()).rejects.toMatchObject({ code: "BLENDER_BUSY" });
  let done = false;
  void running.then(() => {
    done = true;
  });
  await flush();
  expect(done).toBe(false);
  rendering?.close();
  expect(await running).toEqual(png);
});

test("cancels creation by waiting for its identity before removing it without starting", async () => {
  let creating: Process | undefined;
  create = (child) => {
    creating = child;
  };
  const abort = new AbortController();
  const running = runBlender(image, model, recipe, abort.signal);
  const rejected = expect(running).rejects.toMatchObject({ code: "BLENDER_ABORTED" });
  await flush();
  abort.abort();
  creating?.stdout.write(`${"b".repeat(64)}\n`);
  creating?.close();
  await rejected;
  expect(calls.some((c) => c.args.includes("start"))).toBe(false);
  expect(calls.some((c) => c.args.includes("rm"))).toBe(true);
});

test("cancels running work by force-removing and waiting before accepting other work", async () => {
  let rendering: Process | undefined;
  start = (child) => {
    rendering = child;
  };
  remove = (child) => {
    rendering?.close(137);
    child.close();
  };
  const abort = new AbortController();
  const running = runBlender(image, model, recipe, abort.signal);
  const rejected = expect(running).rejects.toMatchObject({ code: "BLENDER_ABORTED" });
  await flush();
  abort.abort();
  await rejected;
  expect(calls.some((c) => c.args.includes("rm") && c.args.includes("--force"))).toBe(true);
  start = undefined;
  remove = undefined;
  list = undefined;
  await expect(launch()).resolves.toEqual(png);
});

test("rejects unexpected exit without leaking stderr", async () => {
  start = (child) => {
    child.stderr.write("secret=/home/private/token");
    child.stdout.write(png);
    child.close(7);
  };
  await expect(launch()).rejects.toMatchObject({
    code: "BLENDER_EXECUTION_FAILED",
    message: "Blender execution failed",
  });
});

test("rejects excessive stderr and does not retain its contents", async () => {
  start = (child) => {
    child.stderr.write(Buffer.alloc(256 * 1024 + 1));
    child.close();
  };
  await expect(launch()).rejects.toMatchObject({ code: "BLENDER_OUTPUT_LIMIT" });
});

test("rejects excessive stdout even with a successful exit", async () => {
  start = (child) => {
    child.stdout.write(Buffer.alloc(80 * 1024 * 1024 + 1));
    child.close();
  };
  await expect(launch()).rejects.toMatchObject({ code: "BLENDER_OUTPUT_LIMIT" });
});

test("rejects an early stdin pipe failure", async () => {
  start = (child) => {
    child.stdin.emit("error", Object.assign(Error("pipe"), { code: "EPIPE" }));
    child.close();
  };
  await expect(launch()).rejects.toMatchObject({ code: "BLENDER_EXECUTION_FAILED" });
});

test("rejects non-local Docker contexts before container creation", async () => {
  fake.spawn.mockImplementation(() => {
    const child = new Process();
    queueMicrotask(() => {
      child.stdout.write("ssh://remote.example\n");
      child.close();
    });
    return child;
  });
  await expect(launch()).rejects.toMatchObject({ code: "BLENDER_UNAVAILABLE" });
  expect(fake.spawn).toHaveBeenCalledTimes(1);
});

test("reports unavailable Docker without leaking spawn diagnostics", async () => {
  fake.spawn.mockImplementation(() => {
    const child = new Process();
    queueMicrotask(() => {
      child.emit("error", Error("private path"));
      child.close(-2);
    });
    return child;
  });
  await expect(launch()).rejects.toMatchObject({
    code: "BLENDER_UNAVAILABLE",
    message: "Local Blender execution is unavailable",
  });
});

test("kills and cleans timed out work", async () => {
  vi.useFakeTimers();
  let rendering: Process | undefined;
  start = (child) => {
    rendering = child;
  };
  remove = (child) => {
    rendering?.close(137);
    child.close();
  };
  const running = launch();
  const rejected = expect(running).rejects.toMatchObject({ code: "BLENDER_TIMEOUT" });
  await vi.advanceTimersByTimeAsync(130_001);
  await rejected;
});

test("accepts auto-removal only after a successful empty container listing", async () => {
  remove = (child) => {
    child.stderr.write("already removed");
    child.close(1);
  };
  expect(await launch()).toEqual(png);
  expect(calls.some((c) => c.args.includes("container") && c.args.includes("ls"))).toBe(true);
});

test("rejects missing images before attaching", async () => {
  create = (child) => {
    child.close(1);
  };
  await expect(launch()).rejects.toMatchObject({ code: "BLENDER_UNAVAILABLE" });
  expect(calls.some((c) => c.args.includes("start"))).toBe(false);
});

test("keeps execution occupied when the daemon cannot confirm cleanup", async () => {
  // 单独模块实例使故意保留的占用不影响其他用例。
  vi.resetModules();
  const isolated = await import("../../infrastructure/blender.ts");
  remove = (child) => {
    child.close(1);
  };
  list = (child) => {
    child.close(1);
  };
  await expect(isolated.runBlender(image, model, recipe, new AbortController().signal)).rejects.toMatchObject({
    code: "BLENDER_CLEANUP_FAILED",
  });
  await expect(isolated.runBlender(image, model, recipe, new AbortController().signal)).rejects.toMatchObject({
    code: "BLENDER_BUSY",
  });
});
