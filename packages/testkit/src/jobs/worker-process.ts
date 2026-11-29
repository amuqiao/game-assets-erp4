// A worker in its own process, for crash tests: `node worker-process.ts <database url> <options JSON>` launches the
// engine over the fixture types (with another code version when given, on the given bucket) and prints READY; the
// test kills it (SIGKILL) and starts another to watch DBOS recover.
import type { S3StorageOptions } from "@erp4/platform";
import { createFixtureEngine } from "./harness.ts";

const databaseUrl = process.argv[2];
const options = process.argv[3];
if (databaseUrl === undefined || options === undefined)
  throw new Error("usage: worker-process.ts <database url> <options JSON>");
const { codeVersion, storage } = JSON.parse(options) as { codeVersion?: string; storage: S3StorageOptions };
const { engine } = createFixtureEngine({
  databaseUrl,
  storage,
  ...(codeVersion === undefined ? {} : { codeVersion }),
  engine: { executorId: "erp4-crash-worker" },
});
await engine.launchWorker();
process.stdout.write("READY\n");
process.on("SIGTERM", () => {
  engine.shutdown().then(
    () => process.exit(0),
    () => process.exit(1),
  );
});
