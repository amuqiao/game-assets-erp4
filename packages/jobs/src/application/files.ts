// A Job's temporary files (ADR-0014 §6, ADR-0018 §2–§4): a leaf execution writes them to `exports/<job_id>/<name>`
// after the name passed the SDK's file convention, returns their references next to its value, and the success
// transaction registers them (`expires_at` = success + 24 h) and puts them in the shell's `result.files[]`. Downloads
// read the registration; expired files answer 410 before and after the physical deletion, which is a use case here
// (M5 registers it as a system schedule).
import type { Readable } from "node:stream";
import { AppError, type ObjectStorage, type Tx } from "@erp4/platform";
import { exportFileProblems } from "@erp4/sdk";
import { type JobFile, writesFiles } from "../contract/define.ts";
import { isTerminal } from "../contract/enums.ts";
import * as store from "../infrastructure/store.ts";
import type { EngineCore } from "./core.ts";

/** How long a temporary file can be downloaded after its Job succeeded (ADR-0018 §4). */
export const FILE_TTL_MS = 24 * 60 * 60 * 1000;

const PREFIX = "exports/";

export const fileKey = (jobId: string, name: string) => `${PREFIX}${jobId}/${name}`;

/** A file of the shell's `result.files[]` (`JobFileSchema`). */
export interface ShellFile extends JobFile {
  readonly expires_at: string;
}

const invalid = (detail: string) => new AppError("EXPORT_OUTPUT_INVALID", { detail });

/**
 * The files one leaf execution writes. A refused name is remembered: the execution fails with it even when the code
 * caught the error and went on (the engine has the last word, as with an orchestration's end).
 */
export function fileWriter(storage: ObjectStorage, jobId: string) {
  const written = new Map<string, JobFile>();
  let refusal: AppError | undefined;
  return {
    async writeFile(name: string, mediaType: string, bytes: Uint8Array): Promise<JobFile> {
      if (refusal !== undefined) throw refusal;
      const files = [...written.values(), { name, media_type: mediaType }];
      const problem = exportFileProblems(files).find((p) => p.index === files.length - 1);
      if (problem !== undefined) {
        refusal = invalid(`${JSON.stringify(name)}：${problem.message}`);
        throw refusal;
      }
      // A re-run step writes the same name again: the object is replaced (same key, new bytes).
      await storage.put(fileKey(jobId, name), bytes, mediaType);
      const file: JobFile = { name, media_type: mediaType, size_bytes: bytes.byteLength };
      written.set(name, file);
      return file;
    },
    /**
     * The references an execution returned, checked against what it wrote: exactly the written files, each as
     * `writeFile` returned it. Throws EXPORT_OUTPUT_INVALID otherwise.
     */
    filesOf(returned: unknown): JobFile[] {
      if (refusal !== undefined) throw refusal;
      if (!Array.isArray(returned)) throw invalid("执行没有返回 files 列表");
      const files: JobFile[] = [];
      const named = new Set<string>();
      for (const entry of returned as unknown[]) {
        const name = (entry as { name?: unknown } | null)?.name;
        const file = typeof name === "string" ? written.get(name) : undefined;
        const same =
          file !== undefined &&
          (entry as JobFile).media_type === file.media_type &&
          (entry as JobFile).size_bytes === file.size_bytes;
        if (!same || named.has(file.name)) throw invalid(`返回的文件 ${JSON.stringify(name)} 不是本次写入的文件`);
        named.add(file.name);
        files.push(file);
      }
      const missing = [...written.keys()].filter((name) => !named.has(name));
      if (missing.length > 0) throw invalid(`写入的文件没有返回：${missing.join("、")}`);
      return files;
    },
  };
}

/** Registers the files in the success transaction and returns them as the shell shows them. */
export async function registerFiles(tx: Tx, jobId: string, files: readonly JobFile[], now: Date): Promise<ShellFile[]> {
  const expires = new Date(now.getTime() + FILE_TTL_MS);
  await store.insertFiles(
    tx,
    files.map((f) => ({ ...f, job_id: jobId, storage_key: fileKey(jobId, f.name), expires_at: expires })),
  );
  return files.map((f) => ({ ...f, expires_at: expires.toISOString() }));
}

export interface OpenedFile extends JobFile {
  readonly body: Readable;
}

/** The expiry the Job's shell lists for `name`, once its registration is gone (deleted after expiry). */
function listedExpiry(result: unknown, name: string): Date | undefined {
  const files = (result as { files?: unknown } | null)?.files;
  if (!Array.isArray(files)) return undefined;
  const file = (files as { name?: unknown; expires_at?: unknown }[]).find((f) => f.name === name);
  return typeof file?.expires_at === "string" ? new Date(file.expires_at) : undefined;
}

/** J12: the file's bytes; JOB_FILE_NOT_FOUND when the Job has no such file, JOB_FILE_EXPIRED once it expired. */
export async function openFile(core: EngineCore, tx: Tx, jobId: string, name: string): Promise<OpenedFile> {
  const now = core.now();
  const row = await store.readFile(tx, jobId, name);
  if (row === undefined) {
    const expires = listedExpiry((await store.readJob(tx, jobId))?.result ?? null, name);
    if (expires !== undefined && expires.getTime() <= now.getTime())
      throw new AppError("JOB_FILE_EXPIRED", { detail: name });
    throw new AppError("JOB_FILE_NOT_FOUND", { detail: name });
  }
  if (row.expires_at.getTime() <= now.getTime()) throw new AppError("JOB_FILE_EXPIRED", { detail: name });
  const job = await store.readJob(tx, jobId);
  if (job === undefined) throw new AppError("JOB_FILE_NOT_FOUND", { detail: name });
  const type = core.types.get(job.type);
  if (type === undefined) throw new AppError("JOB_TYPE_NOT_FOUND", { detail: job.type });
  if (!writesFiles(type)) throw new AppError("JOB_FILE_NOT_FOUND", { detail: name });
  await type.authorizeFile?.(tx, {
    job_id: job.id,
    game_id: job.game_id,
    params: type.params.parse(job.params),
    basis: job.basis,
    file: { name: row.name, media_type: row.media_type, size_bytes: row.size_bytes },
  });
  const object = await core.storage.openStream(row.storage_key);
  if (object === null) throw new Error(`Registered file ${row.storage_key} is missing from object storage`);
  return { name: row.name, media_type: row.media_type, size_bytes: row.size_bytes, body: object.body };
}

export interface PurgeReport {
  /** Registered files deleted (object and row). */
  readonly files: number;
  /** Unregistered objects deleted (failed or refused attempts, a crash between writing and registering). */
  readonly orphans: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The Job id of an object key `exports/<job_id>/<name>`, or null when the key does not have that shape. */
function jobIdOf(key: string): string | null {
  const id = key.slice(PREFIX.length).split("/")[0] ?? "";
  return UUID.test(id) ? id : null;
}

/**
 * Deletes expired temporary files (ADR-0018 §4): ① registered files past `expires_at`, in one transaction that locks
 * their rows (`SKIP LOCKED`), deletes the objects, then the rows; ② objects under `exports/` older than the time to
 * live that no registration uses, unless their Job is still queued or running (it may register them yet). The Jobs of
 * those orphans are locked while their objects are deleted, so a retry cannot write them again meanwhile; a Job locked
 * elsewhere is left for the next run.
 */
export async function purgeExpiredFiles(core: EngineCore): Promise<PurgeReport> {
  const now = core.now();
  const files = await core.database.transaction(async (tx) => {
    const expired = await store.lockExpiredFiles(tx, now);
    for (const row of expired) await core.storage.delete(row.storage_key);
    await store.deleteFiles(tx, expired);
    return expired.length;
  });
  const cutoff = now.getTime() - FILE_TTL_MS;
  const old = (await core.storage.list(PREFIX)).filter((o) => o.last_modified.getTime() <= cutoff).map((o) => o.key);
  const orphans = await core.database.transaction(async (tx) => {
    const registered = await store.registeredKeys(tx, old);
    const candidates = old.filter((key) => !registered.has(key));
    const ids = [...new Set(candidates.map(jobIdOf).filter((id): id is string => id !== null))];
    const existing = await store.existingJobs(tx, ids);
    const locked = new Map((await store.lockJobsNoWait(tx, [...existing])).map((j) => [j.id, j.state]));
    const deletable = candidates.filter((key) => {
      const id = jobIdOf(key);
      if (id === null || !existing.has(id)) return true;
      const state = locked.get(id);
      return state !== undefined && isTerminal(state);
    });
    for (const key of deletable) await core.storage.delete(key);
    return deletable.length;
  });
  return { files, orphans };
}
