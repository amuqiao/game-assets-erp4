// Packs the export task's input on a plain worker thread started with its own TZ (the time zone test): the packing the
// pool's task runs (without its move back, which only a piscina thread understands), and the thread's local hour of
// 2020-01-01T00:00Z to prove which zone it ran in.
import { parentPort, workerData } from "node:worker_threads";
import { packEntries, type ZipTaskInput } from "../../../infrastructure/zip.ts";

const zip = packEntries(workerData as ZipTaskInput);
parentPort?.postMessage({ zip, hour: new Date(Date.UTC(2020, 0, 1)).getHours() });
