// The host's worker in its own process, for crash tests: `node host-worker-process.ts <database url> <s3 options json>`
// assembles the host (example game), launches the engine and prints READY; the test kills it (SIGKILL) and starts
// another to watch the Job recover.

import { Writable } from "node:stream";
import { createAudit, createDatabase, createLogger, createS3Storage, type S3StorageOptions } from "@erp4/platform";
import { assembleHost, createAudioSends, createFakeMatcher, createImageSends } from "../../host/index.ts";

const [databaseUrl, s3Json] = process.argv.slice(2);
if (databaseUrl === undefined || s3Json === undefined)
  throw new Error("usage: host-worker-process.ts <database url> <s3 options json>");
const database = createDatabase({ url: databaseUrl, poolMax: 8, logger: createLogger({ level: "fatal" }) });
const storage = createS3Storage(JSON.parse(s3Json) as S3StorageOptions);
const logger = createLogger({ level: "error", destination: new Writable({ write: (_c, _e, done) => done() }) });
const host = assembleHost({
  platform: { database, storage, audit: createAudit(), logger },
  settings: {
    jobs: { compute_threads: 1 },
    production: {},
    items: { import_max_bytes: 1024 * 1024 },
    images: {},
    audio: {},
  },
  engine: { databaseUrl, computeThreads: 1, applicationName: "erp4-test", queuePollingMs: 50 },
  images: { openai: null, sends: createImageSends(), matcher: createFakeMatcher() },
  audio: { gemini: null, sends: createAudioSends() },
  texts: { openai: null },
});
await host.engine.launchWorker();
process.stdout.write("READY\n");
process.on("SIGTERM", () => {
  host.engine.shutdown().then(
    () => process.exit(0),
    () => process.exit(1),
  );
});
