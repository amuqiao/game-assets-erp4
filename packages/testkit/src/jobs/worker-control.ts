// Starts and kills `worker-process.ts` (crash recovery tests).
import { type ChildProcess, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

export interface WorkerProcess {
  /** Kills it like a crash (SIGKILL) and waits until it is gone. */
  crash(): Promise<void>;
  /** Asks it to shut down (SIGTERM) and waits. */
  stop(): Promise<void>;
}

const ENTRY = fileURLToPath(new URL("./worker-process.ts", import.meta.url));

export function startWorkerProcess(databaseUrl: string, timeoutMs = 60_000): Promise<WorkerProcess> {
  return new Promise((resolve, reject) => {
    const child: ChildProcess = spawn(process.execPath, [ENTRY, databaseUrl], { stdio: ["ignore", "pipe", "inherit"] });
    const timer = setTimeout(() => reject(new Error("worker process did not get ready")), timeoutMs);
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
