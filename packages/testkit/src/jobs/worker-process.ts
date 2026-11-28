// A worker in its own process, for crash tests: `node worker-process.ts <database url> [code version]` launches the
// engine over the fixture types (with another code version when given) and prints READY; the test kills it (SIGKILL)
// and starts another to watch DBOS recover.
import { createFixtureEngine } from "./harness.ts";

const databaseUrl = process.argv[2];
if (databaseUrl === undefined) throw new Error("usage: worker-process.ts <database url>");
const codeVersion = process.argv[3];
const { engine } = createFixtureEngine({
  databaseUrl,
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
