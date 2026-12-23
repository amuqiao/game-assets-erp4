import { Readable } from "node:stream";
import { AppError, type Tx } from "@erp4/platform";
import { beforeEach, expect, test, vi } from "vitest";
import { z } from "zod";
import type { EngineCore } from "../../src/application/core.ts";
import { openFile } from "../../src/application/files.ts";
import { type AnyJobType, defineJob } from "../../src/contract/define.ts";
import * as store from "../../src/infrastructure/store.ts";

vi.mock("../../src/infrastructure/store.ts", () => ({ readFile: vi.fn(), readJob: vi.fn() }));

const now = new Date("2026-12-23T00:00:00Z");
const tx = {} as Tx;
const storedJob = {
  id: "job-1",
  type: "test.files",
  game_id: "game-1",
  params: { object_id: "object-1" },
  basis: { fingerprint: "test-fingerprint", revision: 7 },
  state: "SUCCEEDED",
  parent_job_id: null,
  root_job_id: "job-1",
  call_key: null,
  required: true,
  idempotency_key: null,
  params_hash: "hash",
  target_kind: null,
  target_id: null,
  target_action: null,
  priority: 5,
  handled: false,
  source: "CLI",
  source_ref_kind: null,
  source_ref_id: null,
  request_id: "request-1",
  current_attempt: 1,
  result: {},
  failure: null,
  progress: null,
  created_at: now,
  started_at: now,
  finished_at: now,
} satisfies store.JobRow;
const storedFile: store.FileRow = {
  job_id: storedJob.id,
  name: "out.zip",
  media_type: "application/zip",
  size_bytes: 4,
  storage_key: "exports/job-1/out.zip",
  expires_at: new Date(now.getTime() + 1000),
};
const authorizeFile = vi.fn(async () => {});
const openStream = vi.fn(async () => ({ body: Readable.from(["data"]) }));
const fileType = defineJob({
  type: storedJob.type,
  title: "测试文件",
  description: "测试下载前授权",
  visibility: "PUBLIC",
  kind: "OBJECT_ACTION",
  execution: "LEAF",
  files: true,
  params: z.strictObject({ object_id: z.string() }),
  result: z.strictObject({}),
  errors: [],
  queue: "test.files",
  execute: async () => ({ value: {}, files: [] }),
  authorizeFile,
});
const types = new Map<string, AnyJobType>();
const core = { now: () => now, types, storage: { openStream } } as unknown as EngineCore;

beforeEach(() => {
  vi.clearAllMocks();
  authorizeFile.mockImplementation(async () => {});
  vi.mocked(store.readFile).mockResolvedValue(storedFile);
  vi.mocked(store.readJob).mockResolvedValue(storedJob);
  types.clear();
  types.set(fileType.type, fileType);
});

test("authorizes with persisted job and file facts in the caller transaction before opening the stream", async () => {
  const entered = Promise.withResolvers<void>();
  const authorized = Promise.withResolvers<void>();
  authorizeFile.mockImplementation(async () => {
    entered.resolve();
    await authorized.promise;
  });
  const opening = openFile(core, tx, storedJob.id, storedFile.name);
  await entered.promise;
  expect(openStream).not.toHaveBeenCalled();
  authorized.resolve();
  const file = await opening;
  expect(authorizeFile).toHaveBeenCalledExactlyOnceWith(tx, {
    job_id: storedJob.id,
    game_id: storedJob.game_id,
    params: storedJob.params,
    basis: storedJob.basis,
    file: { name: "out.zip", media_type: "application/zip", size_bytes: 4 },
  });
  expect(openStream).toHaveBeenCalledExactlyOnceWith(storedFile.storage_key);
  const chunks: string[] = [];
  for await (const chunk of file.body) chunks.push(String(chunk));
  expect(chunks.join("")).toBe("data");
});

test("a later authorization refusal blocks repeated downloads before any stream is opened", async () => {
  const file = await openFile(core, tx, storedJob.id, storedFile.name);
  file.body.destroy();
  openStream.mockClear();
  const refusal = new AppError("VALIDATION_FAILED", { detail: "读取资格已撤回" });
  authorizeFile.mockRejectedValueOnce(refusal);
  await expect(openFile(core, tx, storedJob.id, storedFile.name)).rejects.toBe(refusal);
  expect(authorizeFile).toHaveBeenCalledTimes(2);
  expect(openStream).not.toHaveBeenCalled();
});

test("an unexpected authorization error propagates without opening a stream", async () => {
  const error = new Error("authorization storage unavailable");
  authorizeFile.mockRejectedValueOnce(error);
  await expect(openFile(core, tx, storedJob.id, storedFile.name)).rejects.toBe(error);
  expect(openStream).not.toHaveBeenCalled();
});

test("removing the job type prevents old job files from bypassing its authorization", async () => {
  types.clear();
  await expect(openFile(core, tx, storedJob.id, storedFile.name)).rejects.toMatchObject({
    code: "JOB_TYPE_NOT_FOUND",
  });
  expect(openStream).not.toHaveBeenCalled();
});

test("a registered type that no longer produces files cannot serve old files", async () => {
  const { files: _files, authorizeFile: _authorizeFile, ...base } = fileType;
  types.set(fileType.type, { ...base, execute: async () => ({}) });
  await expect(openFile(core, tx, storedJob.id, storedFile.name)).rejects.toMatchObject({
    code: "JOB_FILE_NOT_FOUND",
  });
  expect(openStream).not.toHaveBeenCalled();
});

test("a file without its stored job cannot be downloaded", async () => {
  vi.mocked(store.readJob).mockResolvedValueOnce(undefined);
  await expect(openFile(core, tx, storedJob.id, storedFile.name)).rejects.toMatchObject({
    code: "JOB_FILE_NOT_FOUND",
  });
  expect(openStream).not.toHaveBeenCalled();
});

test("file expiry still refuses downloads before authorization or opening a stream", async () => {
  vi.mocked(store.readFile).mockResolvedValueOnce({ ...storedFile, expires_at: now });
  await expect(openFile(core, tx, storedJob.id, storedFile.name)).rejects.toMatchObject({
    code: "JOB_FILE_EXPIRED",
  });
  expect(authorizeFile).not.toHaveBeenCalled();
  expect(openStream).not.toHaveBeenCalled();
});

test("file types without a business authorization hook still serve their files", async () => {
  const { authorizeFile: _authorizeFile, ...withoutHook } = fileType;
  types.set(fileType.type, withoutHook);
  const file = await openFile(core, tx, storedJob.id, storedFile.name);
  file.body.destroy();
  expect(openStream).toHaveBeenCalledExactlyOnceWith(storedFile.storage_key);
});
