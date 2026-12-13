// The real backend processes for e2e (ADR-0037 §1): `src/migrate.ts`, then `src/worker.ts` and `src/api.ts` as child
// processes on a test database and bucket of the shared containers, configured only through their environment (the
// same strict ERP4_* configuration as development). Each runs in its own temporary directory, so its `var/log` stays
// out of the repository. Output is kept to explain a process that dies or a test that fails. The worker can be stopped
// and started again, so a test can hold accepted Jobs in their queues while it changes what they will read. On request
// the api also opens its LAN play listener (ADR-0029 §4) on a private address of this machine, when it has one.
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, isIP } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { lanAddresses } from "@erp4/platform";
import { createTestDatabase, type TestDatabase, testServices, uniqueBucketName } from "@erp4/testkit";
import { waitUntil } from "@erp4/testkit/jobs";

const entry = (name: "migrate" | "worker" | "api") => fileURLToPath(new URL(`../../src/${name}.ts`, import.meta.url));

/** A port nobody listens on right now on `host` (the api's configuration needs a fixed number). */
async function freePort(host = "127.0.0.1"): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, host, resolve);
  });
  const address = server.address();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (address === null || typeof address === "string") throw new Error("no port assigned");
  return address.port;
}

interface Running {
  readonly name: string;
  readonly child: ChildProcess;
  readonly exited: Promise<number | null>;
  output(): string;
}

function start(name: "migrate" | "worker" | "api", env: NodeJS.ProcessEnv, cwd: string): Running {
  const child = spawn(process.execPath, [entry(name)], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  const keep = (chunk: Buffer) => {
    // The tail is enough to explain a failure.
    output = (output + chunk.toString()).slice(-20_000);
  };
  child.stdout?.on("data", keep);
  child.stderr?.on("data", keep);
  const exited = new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => resolve(code));
  });
  return { name, child, exited, output: () => output };
}

/** The first IPv4 address of this machine that the LAN listener accepts (private, not loopback), or null. */
export function privateIpv4(): string | null {
  return lanAddresses(networkInterfaces()).find((a) => isIP(a.address) === 4)?.address ?? null;
}

export interface BackendProcesses {
  /** `http://127.0.0.1:<port>`: the api process. */
  readonly apiUrl: string;
  /** The LAN play listener: its address and the `Host` it answers (`<address>:<port>`); null when it is off. */
  readonly lan: { readonly host: string; readonly port: number; readonly publicHost: string } | null;
  /** The processes' recent output (for failure messages). */
  output(): string;
  /** Stops the worker process (SIGTERM) and waits until it exits: accepted Jobs stay queued. */
  stopWorker(): Promise<void>;
  /** Starts a new worker process on the same database and bucket; it picks up the queued Jobs. */
  startWorker(): void;
  stop(): Promise<void>;
}

/**
 * Migrates a fresh database and bucket with the migrate process, starts the worker and api processes and waits (with a
 * deadline) until the api answers and reports the worker UP.
 */
export async function startBackend(options: {
  readonly readyTimeoutMs: number;
  /** A private address to open the LAN play listener on (see `privateIpv4`); off when absent. */
  readonly lanHost?: string;
}): Promise<BackendProcesses> {
  const testDb: TestDatabase = await createTestDatabase();
  const { s3 } = testServices();
  const port = await freePort();
  const apiUrl = `http://127.0.0.1:${port}`;
  const lan =
    options.lanHost === undefined
      ? null
      : await freePort(options.lanHost).then((lanPort) => ({
          host: options.lanHost as string,
          port: lanPort,
          publicHost: `${options.lanHost}:${lanPort}`,
        }));
  // Nothing from the developer's shell configures these processes: only the variables below.
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("ERP4_")));
  const env: NodeJS.ProcessEnv = {
    ...inherited,
    ERP4_DATABASE_URL: testDb.url,
    ERP4_S3_ENDPOINT: s3.endpoint,
    ERP4_S3_REGION: s3.region,
    ERP4_S3_FORCE_PATH_STYLE: "true",
    ERP4_S3_BUCKET: uniqueBucketName(),
    ERP4_S3_ACCESS_KEY_ID: s3.accessKeyId,
    ERP4_S3_SECRET_ACCESS_KEY: s3.secretAccessKey,
    ERP4_WEB_PORT: String(await freePort()),
    ERP4_API_HOST: "127.0.0.1",
    ERP4_API_PORT: String(port),
    ERP4_API_URL: apiUrl,
    ERP4_PLAY_PORT: String(lan?.port ?? (await freePort())),
    ...(lan === null ? {} : { ERP4_PLAY_HOST: lan.host, ERP4_PLAY_PUBLIC_HOST: lan.publicHost }),
    ERP4_DEV_ENDPOINTS: "false",
    ERP4_LOG_LEVEL: "warn",
    ERP4_JOBS_COMPUTE_THREADS: "1",
  };
  const cwd = mkdtempSync(join(tmpdir(), "erp4-e2e-"));
  const running: Running[] = [];
  const output = () => running.map((r) => `--- ${r.name} ---\n${r.output()}`).join("\n");

  const halt = async (r: Running) => {
    if (r.child.exitCode === null && r.child.signalCode === null) r.child.kill("SIGTERM");
    await r.exited;
  };
  const stop = async () => {
    await Promise.all(running.map(halt));
    await testDb.drop();
    rmSync(cwd, { recursive: true, force: true });
  };

  try {
    const migrate = start("migrate", env, cwd);
    running.push(migrate);
    const code = await migrate.exited;
    if (code !== 0) throw new Error(`migrate exited with ${code}\n${output()}`);

    // The api first: it syncs the product declarations before listening, and the worker refuses to start on
    // declarations the api has not synced (ADR-0043 §2).
    running.push(start("api", env, cwd));
    await waitUntil(
      async () => {
        const dead = running.find((r) => r.name !== "migrate" && r.child.exitCode !== null);
        if (dead !== undefined) throw new Error(`${dead.name} exited with ${dead.child.exitCode}`);
        // Refused while the api is still starting: not an answer yet.
        const response = await fetch(`${apiUrl}/api/system-status`).catch(() => null);
        return response !== null && response.status === 200;
      },
      options.readyTimeoutMs,
      "api answering",
    );
    running.push(start("worker", env, cwd));
    await waitUntil(
      async () => {
        const dead = running.find((r) => r.name !== "migrate" && r.child.exitCode !== null);
        if (dead !== undefined) throw new Error(`${dead.name} exited with ${dead.child.exitCode}`);
        const response = await fetch(`${apiUrl}/api/system-status`);
        if (response.status !== 200) return false;
        const status = (await response.json()) as { worker: { status: string } };
        return status.worker.status === "UP";
      },
      options.readyTimeoutMs,
      "api answering with the worker UP",
    ).catch((error: unknown) => {
      throw new Error(`${error instanceof Error ? error.message : String(error)}\n${output()}`);
    });
  } catch (error) {
    await stop();
    throw error;
  }
  const workers = () => running.filter((r) => r.name === "worker" && r.child.exitCode === null && !r.child.killed);
  return {
    apiUrl,
    lan,
    output,
    stopWorker: async () => {
      const alive = workers();
      if (alive.length !== 1) throw new Error(`expected one running worker, found ${alive.length}`);
      await halt(alive[0] as Running);
    },
    startWorker: () => {
      if (workers().length !== 0) throw new Error("a worker is already running");
      running.push(start("worker", env, cwd));
    },
    stop,
  };
}
