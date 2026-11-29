// Exporting the originals of chosen items as one ZIP (I10; ADR-0040 §2.3, ADR-0012 §1; M5 2E). Admission: an
// `items.export` Job with the request's idempotency key (ADR-0009 §3: a known key replays before any check); every id
// must name a live item of the game (VALIDATION_FAILED, `/item_ids/<i>` REF_NOT_FOUND — the endpoint's precheck; the
// type's own hook judges the same for `POST /jobs`, under `/params`). Execution (one leaf step, safe to run again):
// read the rows, judge the stored sizes against 512 MB before any byte is read (ITEM_EXPORT_TOO_LARGE), read each
// distinct original once and check it against its digest (ITEM_CONTENT_MISSING, every missing item listed), check the
// entry names (ADR-0014 §6, EXPORT_OUTPUT_INVALID) and pack them into one deterministic ZIP on the thread pool: the
// same items give the same bytes whatever their order. An item deleted after admission is still exported; a purged one
// fails the Job.
import type { JobView } from "@erp4/jobs";
import { AppError, blobKey, type Database, type FieldError, requireContext, sha256Hex, type Tx } from "@erp4/platform";
import { EXPORT_FILE_TYPES, zipEntryProblems } from "@erp4/sdk";
import { entryPath, exportBytes, ITEM_EXPORT_FILE, ITEM_EXPORT_MAX_BYTES, levelOf } from "../domain/export.ts";
import type { ItemsDeps } from "./deps.ts";
import type { ItemRecord, ItemStore } from "./ports.ts";

export const EXPORT_JOB_TYPE = "items.export";

export interface ExportParams {
  readonly item_ids: readonly string[];
}

/**
 * Every requested id that names no live item of the game, as field errors under `prefix` (`/item_ids/<i>` for I10,
 * `/params/item_ids/<i>` for a submission through `POST /jobs`).
 */
export async function checkExportIds(
  tx: Tx,
  items: Pick<ItemStore, "records">,
  gameId: string,
  ids: readonly string[],
  prefix: string,
): Promise<void> {
  const live = new Set(
    (await items.records(tx, gameId, ids)).filter((r) => r.deleted_at === null).map((r) => r.id.toLowerCase()),
  );
  const errors: FieldError[] = ids.flatMap((id, index) =>
    live.has(id.toLowerCase())
      ? []
      : [{ pointer: `${prefix}/item_ids/${index}`, code: "REF_NOT_FOUND" as const, message: `件 ${id} 不存在` }],
  );
  if (errors.length > 0) throw new AppError("VALIDATION_FAILED", { errors });
}

/** I10: the admitted Job, or the one the same key admitted before (`replayed`). */
export async function exportItems(
  tx: Tx,
  deps: ItemsDeps,
  gameId: string,
  request: { readonly item_ids: readonly string[]; readonly idempotencyKey: string | undefined },
): Promise<{ readonly job: JobView; readonly replayed: boolean }> {
  const context = requireContext();
  if (context.source === undefined) throw new Error("A write request runs without a source");
  const admitted = await deps.jobs.admit(tx, {
    game_id: gameId,
    type: EXPORT_JOB_TYPE,
    params: { item_ids: request.item_ids },
    source: context.source,
    request_id: context.request_id,
    precheck: (checkTx) => checkExportIds(checkTx, deps.items, gameId, request.item_ids, ""),
    ...(request.idempotencyKey === undefined ? {} : { idempotency_key: request.idempotencyKey }),
  });
  const job = await deps.jobs.readJob(tx, admitted.job.id);
  if (job === undefined) throw new Error(`Job ${admitted.job.id} vanished after admission`);
  return { job, replayed: admitted.replayed };
}

/** One ZIP entry before packing. */
export interface PackEntry {
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly level: 0 | 6;
}

/** What the execution writes through (`ctx.writeFile`), packs with (the thread pool) and is aborted by (`ctx.signal`). */
export interface ExportIo {
  readonly writeFile: (
    name: string,
    mediaType: string,
    bytes: Uint8Array,
  ) => Promise<{ name: string; media_type: string; size_bytes: number }>;
  readonly zip: (entries: readonly PackEntry[]) => Promise<Uint8Array>;
  readonly signal: AbortSignal;
}

export interface ExportDeps {
  readonly database: Pick<Database, "transaction">;
  readonly items: Pick<ItemStore, "records">;
  /** The bytes of a stored file by object key, null when the object is missing. */
  readonly readObject: (key: string) => Promise<Uint8Array | null>;
}

const missing = (ids: readonly string[]) =>
  new AppError("ITEM_CONTENT_MISSING", { detail: `件的原件不可用：${[...new Set(ids)].sort().join("、")}` });

/** Each distinct original read once and checked against its digest; every item whose original is missing listed. */
async function readOriginals(deps: ExportDeps, records: readonly ItemRecord[]): Promise<Map<string, Uint8Array>> {
  const bySha = new Map<string, string[]>();
  for (const r of records) bySha.set(r.content.sha256, [...(bySha.get(r.content.sha256) ?? []), r.id]);
  const bytes = new Map<string, Uint8Array>();
  const absent: string[] = [];
  for (const [sha, holders] of [...bySha].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const loaded = await deps.readObject(blobKey(sha));
    if (loaded === null || sha256Hex(loaded) !== sha) absent.push(...holders);
    else bytes.set(sha, loaded);
  }
  if (absent.length > 0) throw missing(absent);
  return bytes;
}

/** The execution of `items.export`: the type's own result is the number of items packed. */
export async function runItemExport(deps: ExportDeps, io: ExportIo, gameId: string, params: ExportParams) {
  const ids = [...new Set(params.item_ids.map((id) => id.toLowerCase()))];
  const records = await deps.database.transaction((tx) => deps.items.records(tx, gameId, ids));
  const found = new Set(records.map((r) => r.id.toLowerCase()));
  const purged = ids.filter((id) => !found.has(id));
  if (purged.length > 0) throw missing(purged);
  const total = exportBytes(records.map((r) => r.content));
  if (total > ITEM_EXPORT_MAX_BYTES)
    throw new AppError("ITEM_EXPORT_TOO_LARGE", {
      detail: `所选件的原件共 ${total} 字节，上限 ${ITEM_EXPORT_MAX_BYTES} 字节`,
    });
  const originals = await readOriginals(deps, records);
  const entries = records.map((r) => ({
    // The file convention's canonical extension, `bin` for a media type outside its list.
    path: entryPath(r.id, EXPORT_FILE_TYPES[r.content.media_type]?.[0] ?? "bin"),
    bytes: originals.get(r.content.sha256) as Uint8Array,
    level: levelOf(r.content.media_type),
  }));
  const problems = entries.flatMap((e) => zipEntryProblems(e.path).map((p) => `条目「${e.path}」${p}`));
  if (problems.length > 0) throw new AppError("EXPORT_OUTPUT_INVALID", { detail: problems.slice(0, 5).join("；") });
  const zip = await io.zip(entries);
  // Aborted after the packing finished: the ZIP is dropped, not written.
  io.signal.throwIfAborted();
  const file = await io.writeFile(ITEM_EXPORT_FILE, "application/zip", zip);
  return { value: { item_count: records.length }, files: [file] };
}
