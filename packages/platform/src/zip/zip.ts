// The deterministic ZIP (ADR-0026 §5, ADR-0004 「M3 依赖」), shared by the album export and the item export (I10,
// ADR-0012 §1: the thread-pool task is platform foundation, agent 裁决，M5): fflate `zipSync` with entries sorted by
// path, one fixed modification time and a fixed compression level per entry, so the same entries always give the same
// bytes. fflate turns `mtime` into DOS time with local-time getters, so the fixed time is built in local time
// (`new Date(1980, 0, 1)`): any time zone then writes 1980-01-01 00:00 and the bytes do not depend on the TZ.
//
// This file is also the thread-pool task file (`packZip`, loaded by a piscina thread, see `zip-task.ts`): Node strips
// the types itself, so it imports nothing but fflate and keeps to erasable syntax. The ZIP goes back moved, not
// copied: the task declares `moveResult` and the engine's runner moves what `packZip` returns.
import { type Zippable, zipSync } from "fflate";

export interface ZipEntry {
  readonly path: string;
  readonly bytes: Uint8Array;
  /** 0 stores (already compressed media), 6 deflates. */
  readonly level: 0 | 6;
}

/** What the thread receives: each entry's bytes in an exact-length buffer of its own, moved to the thread. */
export interface ZipTaskInput {
  readonly entries: readonly { readonly path: string; readonly level: 0 | 6; readonly bytes: ArrayBuffer }[];
}

/** Packs the entries; paths must be unique (the caller checked them). */
export function deterministicZip(entries: readonly ZipEntry[]): Uint8Array {
  const mtime = new Date(1980, 0, 1);
  const files: Zippable = {};
  const sorted = [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (const entry of sorted) {
    if (Object.hasOwn(files, entry.path)) throw new Error(`ZIP entry ${entry.path} appears twice`);
    // Integer-like keys would be enumerated first by the engine and break the sorted order.
    if (/^(0|[1-9]\d*)$/.test(entry.path)) throw new Error(`ZIP entry ${entry.path} is an integer-like key`);
    files[entry.path] = [entry.bytes, { level: entry.level, mtime }];
  }
  return zipSync(files, { mtime });
}

/**
 * The thread's side: packs the moved buffers (paths and levels travel with them). fflate's output is a fresh
 * exact-length buffer nothing else holds, so the engine moves it back without copying (`moveResult`).
 */
export function packZip(input: ZipTaskInput): Uint8Array {
  return deterministicZip(input.entries.map((e) => ({ path: e.path, level: e.level, bytes: new Uint8Array(e.bytes) })));
}
