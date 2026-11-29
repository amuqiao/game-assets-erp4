// The export's ZIP packing on the thread pool (ADR-0026 §5, ADR-0014 §4): the platform's own task file (`zip.ts`,
// export `packZip`) run through the leaf's `ctx.compute`, so cancel and the deadline abort it (the thread is
// terminated; nothing comes back to be written). Each entry is first copied into an exact-length `ArrayBuffer` of its
// own and that copy is moved: an entry may be a slice of a larger buffer (Node's shared pool for small Buffers) or
// share one buffer with another entry, and moving those directly would hand over the whole block or list a buffer
// twice (DataCloneError). The caller's bytes stay intact; the copies are detached once the task starts and nothing
// reads them again. The ZIP comes back by structured clone (one copy of it): piscina's `move` would have to be
// imported by the task file, and albums does not declare piscina.
import { type ComputeTask, defineComputeTask } from "@erp4/sdk";
import type { ZipEntry, ZipTaskInput } from "./zip.ts";

/** Runs a task on the leaf's thread pool (`ctx.compute`). */
export type ComputeRun = <I, O>(task: ComputeTask<I, O>, input: I) => Promise<O>;

export const ZIP_TASK: ComputeTask<ZipTaskInput, Uint8Array> = defineComputeTask<ZipTaskInput, Uint8Array>({
  id: "albums.zip",
  file: new URL("./zip.ts", import.meta.url).href,
  export: "packZip",
  transfer: (input) => input.entries.map((e) => e.bytes),
});

/** The thread's input: every entry's bytes copied into a fresh buffer of exactly its length. */
export function zipTaskInput(entries: readonly ZipEntry[]): ZipTaskInput {
  return {
    entries: entries.map((e) => {
      const copy = new Uint8Array(e.bytes.byteLength);
      copy.set(e.bytes);
      return { path: e.path, level: e.level, bytes: copy.buffer };
    }),
  };
}

/** Packs the entries on the thread pool. */
export function zipInPool(compute: ComputeRun, entries: readonly ZipEntry[]): Promise<Uint8Array> {
  return compute(ZIP_TASK, zipTaskInput(entries));
}
