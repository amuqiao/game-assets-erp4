// The images harness's worker in its own process, for crash tests: `node worker-process.ts <database url> <options
// JSON>` launches the engine with the given boot id (so a test can arm failpoints for this process only) and prints
// READY; the test kills it (SIGKILL) and starts another one, which recovers the workflows under the same executor id.
import type { S3StorageOptions } from "@erp4/platform";
import { createImagesHarness } from "./harness.ts";

const CRASH_EXECUTOR = "erp4-images-crash";

const databaseUrl = process.argv[2];
const options = process.argv[3];
if (databaseUrl === undefined || options === undefined)
  throw new Error("usage: worker-process.ts <database url> <options JSON>");
const { storage, bootId } = JSON.parse(options) as { storage: S3StorageOptions; bootId: string };
const harness = createImagesHarness({ databaseUrl, storage, bootId, executorId: CRASH_EXECUTOR });
await harness.engine.launchWorker();
process.stdout.write("READY\n");
process.on("SIGTERM", () => {
  harness.close().then(
    () => process.exit(0),
    () => process.exit(1),
  );
});
