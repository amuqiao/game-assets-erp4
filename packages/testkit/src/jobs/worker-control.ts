// Starts and kills `worker-process.ts` (crash recovery tests).
import { type ChildProcess, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { S3StorageOptions } from "@erp4/platform";

export interface WorkerProcess {
  /** Kills it like a crash (SIGKILL) and waits until it is gone. */
  crash(): Promise<void>;
  /** Asks it to shut down (SIGTERM) and waits. */
  stop(): Promise<void>;
}

const ENTRY = fileURLToPath(new URL("./worker-process.ts", import.meta.url));

export interface WorkerProcessOptions {
  /** The bucket of the test's engine (`EngineParts.storageOptions`), so files written there are the same ones. */
  readonly storage: S3StorageOptions;
  /** Runs the fixture types with another code version (changed code after a restart). */
  readonly codeVersion?: string;
  readonly timeoutMs?: number;
}

export function startWorkerProcess(databaseUrl: string, options: WorkerProcessOptions): Promise<WorkerProcess> {
  const passed = {
    storage: options.storage,
    ...(options.codeVersion === undefined ? {} : { codeVersion: options.codeVersion }),
  };
  const args = [ENTRY, databaseUrl, JSON.stringify(passed)];
  return new Promise((resolve, reject) => {
    const child: ChildProcess = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "inherit"] });
    const timer = setTimeout(() => reject(new Error("worker process did not get ready")), options.timeoutMs ?? 60_000);
    const exited = new Promise<void>((done) => child.once("exit", () => done()));
    child.once("error", reject);
    child.stdout?.on("data", (chunk: Buffer) => {
      if (!chunk.toString().includes("READY")) return;
      clearTimeout(timer);
      const kill = async (signal: NodeJS.Signals) => {
        if (child.exitCode === null && child.signalCode === null) child.kill(signal);
        await exited;
      };
      resolve({ crash: () => kill("SIGKILL"), stop: () => kill("SIGTERM") });
    });
  });
}
