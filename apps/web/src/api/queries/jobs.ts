// Jobs (ADR-0014, ADR-0015, ADR-0040 §2.2): the list (J1) and one Job (J2), both polled every 2 seconds while anything
// shown is unfinished and stopping once all of it has finished (ADR-0031 §3); attempts and steps (J11); submit (J3,
// with `validate_only` for the check while typing and an `Idempotency-Key` for the real submit); retry (J5) and cancel
// (J6), each also in batches of up to 200 (J8, J9; 207 per Job); 已处理 (J7), batched by the page as calls of at most 5
// at a time (ADR-0009 §4); a Job's temporary files (J12). Query keys follow `[game_id, resource, params]`; a change invalidates the game's jobs.
import type { components, operations } from "@erp4/api-types";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { ApiError, api, unwrap } from "../client.ts";

type Schemas = components["schemas"];
export type Job = Schemas["Job"];
export type JobState = Schemas["JobState"];
export type JobAttempt = Schemas["JobAttempt"];
export type JobListQuery = NonNullable<operations["listJobs"]["parameters"]["query"]>;
export type JobSubmission = Schemas["JobSubmission"];

export const JOB_POLL_MS = 2000;
const UNFINISHED: ReadonlySet<JobState> = new Set(["QUEUED", "RUNNING"]);

export const isUnfinished = (job: Pick<Job, "state">): boolean => UNFINISHED.has(job.state);

/** Polls while any of the Jobs is unfinished; the poll that sees them all finished is the last. */
const pollWhile = (jobs: readonly Job[] | undefined): number | false =>
  jobs?.some(isUnfinished) ? JOB_POLL_MS : false;

const gamePath = (gameId: string) => ({ game_id: gameId });
const jobPath = (gameId: string, jobId: string) => ({ game_id: gameId, job_id: jobId });
const CLIENT = { "x-client": "WORKBENCH" as const };

/**
 * J1: one page of Jobs under `query`. It polls while a shown Job is unfinished; `always` keeps polling a list that
 * watches for new Jobs (首页「进行中」).
 */
export const useJobs = (gameId: string, query: JobListQuery, enabled = true, always = false) =>
  useQuery({
    queryKey: [gameId, "jobs", query],
    queryFn: async () =>
      unwrap(await api.GET("/api/games/{game_id}/jobs", { params: { path: gamePath(gameId), query } })),
    placeholderData: keepPreviousData,
    refetchInterval: (q) => (always ? JOB_POLL_MS : pollWhile(q.state.data?.items)),
    enabled,
  });

/** 过程、失败成果和证据共用完整任务树。按稳定顺序读取，不能将首页误作全部子任务。 */
export const useJobTree = (gameId: string, rootId: string, enabled = true, watch = false) =>
  useQuery<{ items: Job[] }>({
    queryKey: [gameId, "jobs", "tree", rootId, watch],
    enabled,
    refetchInterval: (q) => (watch ? JOB_POLL_MS : pollWhile(q.state.data?.items)),
    queryFn: async ({ signal }) => {
      const items: Job[] = [];
      for (let page = 1; ; page++) {
        const result = unwrap(
          await api.GET("/api/games/{game_id}/jobs", {
            signal,
            params: {
              path: gamePath(gameId),
              query: {
                root_job_id: rootId,
                visibility: ["PUBLIC", "INTERNAL"],
                sort: ["created_at"],
                page_size: 200,
                page,
              },
            },
          }),
        );
        items.push(...result.items);
        if (items.length >= result.total) return { items };
        if (result.items.length === 0) throw new Error("任务树分页不完整，请刷新后重试");
      }
    },
  });

/** J2: one Job. */
export const useJob = (gameId: string, jobId: string | undefined) =>
  useQuery({
    queryKey: [gameId, "job", jobId],
    queryFn: async () =>
      unwrap(
        await api.GET("/api/games/{game_id}/jobs/{job_id}", { params: { path: jobPath(gameId, jobId as string) } }),
      ),
    refetchInterval: (q) => pollWhile(q.state.data ? [q.state.data] : undefined),
    enabled: jobId !== undefined,
  });

/**
 * J11: the Job's attempts with their steps, polled with the Job while it is unfinished; keyed by the Job's state and
 * attempt too, so the read after it finishes (or is retried) shows the final steps.
 */
export const useJobAttempts = (gameId: string, job: Pick<Job, "id" | "state" | "attempt">) =>
  useQuery({
    queryKey: [gameId, "job-attempts", job.id, job.state, job.attempt],
    queryFn: async ({ signal }) => {
      const items: JobAttempt[] = [];
      for (let page = 1; ; page++) {
        const result = unwrap(
          await api.GET("/api/games/{game_id}/jobs/{job_id}/attempts", {
            signal,
            params: { path: jobPath(gameId, job.id), query: { page, page_size: 200 } },
          }),
        );
        items.push(...result.items);
        if (items.length >= result.total) return { items };
        if (result.items.length === 0) throw new Error("尝试记录分页不完整，请刷新后重试");
      }
    },
    refetchInterval: isUnfinished(job) ? JOB_POLL_MS : false,
  });

/** J3 with `validate_only=true`: resolves when the parameters would be accepted, throws the problem otherwise. */
export async function validateJob(gameId: string, submission: JobSubmission): Promise<void> {
  const result = await api.POST("/api/games/{game_id}/jobs", {
    params: { path: gamePath(gameId), header: CLIENT, query: { validate_only: true } },
    body: submission,
  });
  const data = unwrap(result);
  if (!("ok" in data)) throw new Error("validate_only answered with a Job");
}

/** J3: submits under the form's idempotency key; a replay of the same key and parameters returns the same Job. */
export function useSubmitJob(gameId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ submission, key }: { submission: JobSubmission; key: string }): Promise<Job> => {
      const result = await api.POST("/api/games/{game_id}/jobs", {
        params: { path: gamePath(gameId), header: { ...CLIENT, "idempotency-key": key } },
        body: submission,
      });
      const data = unwrap(result);
      if ("ok" in data) throw new Error("submit answered with a check result");
      return data;
    },
    onSuccess: () => client.invalidateQueries({ queryKey: [gameId, "jobs"] }),
  });
}

/** Invalidates what a retry or a cancel changes: the lists, the Job and its attempts. */
const invalidateJob = (client: ReturnType<typeof useQueryClient>, gameId: string) =>
  Promise.all(
    ["jobs", "job", "job-attempts"].map((resource) => client.invalidateQueries({ queryKey: [gameId, resource] })),
  );

/** J5: retries the Job (the failed root), optionally from a node of its failure chain. */
export function useRetryJob(gameId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ jobId, nodeJobId }: { jobId: string; nodeJobId?: string }) =>
      unwrap(
        await api.POST("/api/games/{game_id}/jobs/{job_id}:retry", {
          params: { path: jobPath(gameId, jobId), header: CLIENT },
          body: nodeJobId === undefined ? {} : { node_job_id: nodeJobId },
        }),
      ),
    onSuccess: () => invalidateJob(client, gameId),
  });
}

/** J6: cancels the root and its tree. */
export function useCancelJob(gameId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (jobId: string) =>
      unwrap(
        await api.POST("/api/games/{game_id}/jobs/{job_id}:cancel", {
          params: { path: jobPath(gameId, jobId), header: CLIENT },
        }),
      ),
    onSuccess: () => invalidateJob(client, gameId),
  });
}

export type JobBatchResult = Schemas["BatchResult"]["results"][number];

/** J8 / J9: retries or cancels up to 200 Jobs, each judged on its own; one result per Job. */
export function useBatchJobs(gameId: string, action: "retry" | "cancel") {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (jobIds: readonly string[]): Promise<JobBatchResult[]> => {
      const options = { params: { path: gamePath(gameId), header: CLIENT }, body: { job_ids: [...jobIds] } };
      const result =
        action === "retry"
          ? await api.POST("/api/games/{game_id}/jobs:batch-retry", options)
          : await api.POST("/api/games/{game_id}/jobs:batch-cancel", options);
      return unwrap(result).results;
    },
    onSettled: () => invalidateJob(client, gameId),
  });
}

/** J7: marks one Job as handled or not. */
async function setHandled(gameId: string, jobId: string, handled: boolean): Promise<Job> {
  return unwrap(
    await api.PATCH("/api/games/{game_id}/jobs/{job_id}", {
      params: { path: jobPath(gameId, jobId), header: CLIENT },
      headers: { "Content-Type": "application/merge-patch+json" },
      body: { handled },
    }),
  );
}

/** J7 for one Job (its detail's 标记已处理 / 取消已处理). */
export function useSetJobHandled(gameId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ jobId, handled }: { jobId: string; handled: boolean }) => setHandled(gameId, jobId, handled),
    onSuccess: () => invalidateJob(client, gameId),
  });
}

/** How many J7 calls a batch runs at once (ADR-0009 §4). */
export const HANDLED_CONCURRENCY = 5;

/**
 * 标记已处理 for many Jobs without a batch endpoint: J7 per Job, at most 5 at a time, each outcome turned into the same
 * per-Job result a 207 carries (a refusal keeps its problem; anything else that is not an api answer is thrown).
 */
export function useBatchSetHandled(gameId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (jobIds: readonly string[]): Promise<JobBatchResult[]> => {
      const results: JobBatchResult[] = new Array(jobIds.length);
      let next = 0;
      const worker = async () => {
        while (next < jobIds.length) {
          const at = next++;
          const id = jobIds[at] as string;
          try {
            await setHandled(gameId, id, true);
            results[at] = { id, status: 200 };
          } catch (error) {
            if (!(error instanceof ApiError)) throw error;
            results[at] = {
              id,
              status: error.status,
              problem: {
                type: "about:blank",
                title: error.title,
                status: error.status,
                code: error.code,
                request_id: error.requestId ?? "",
              },
            };
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(HANDLED_CONCURRENCY, jobIds.length) }, worker));
      return results;
    },
    onSettled: () => invalidateJob(client, gameId),
  });
}

/** The platform's result shell of a Job that writes files (ADR-0040 §2.2): `files[]` beside the type's own fields. */
const filesShell = z.object({
  files: z.array(
    z.object({ name: z.string(), media_type: z.string(), size_bytes: z.int(), expires_at: z.iso.datetime() }),
  ),
});

export type JobFile = z.output<typeof filesShell>["files"][number];

/** The files a finished Job wrote; null when its result lacks the shell (an error to show, never guessed at). */
export function jobFilesOf(job: Pick<Job, "result">): JobFile[] | null {
  const parsed = filesShell.safeParse(job.result);
  return parsed.success ? parsed.data.files : null;
}

/** What a page shows for a result without the files shell. */
export const NO_FILES_SHELL = "结果不符合导出文件的平台外壳";
