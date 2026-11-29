// Jobs (ADR-0014, ADR-0015, ADR-0040 §2.2): the list (J1) and one Job (J2), both polled every 2 seconds while anything
// shown is unfinished and stopping once all of it has finished (ADR-0031 §3); attempts and steps (J11); submit (J3,
// with `validate_only` for the check while typing and an `Idempotency-Key` for the real submit); retry (J5) and cancel
// (J6); a Job's temporary files (J12). Query keys follow `[game_id, resource, params]`; a change invalidates the game's jobs.
import type { components, operations } from "@erp4/api-types";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { api, unwrap } from "../client.ts";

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
    queryFn: async () =>
      unwrap(
        await api.GET("/api/games/{game_id}/jobs/{job_id}/attempts", { params: { path: jobPath(gameId, job.id) } }),
      ),
    placeholderData: keepPreviousData,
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

/**
 * J12: downloads one of the Job's files and hands it to the browser as a saved file. Read through the client, not a
 * plain link, so an expired file (`410 JOB_FILE_EXPIRED`) reaches the page as an `ApiError` it can explain.
 */
export async function downloadJobFile(gameId: string, jobId: string, name: string): Promise<void> {
  const blob = unwrap(
    await api.GET("/api/games/{game_id}/jobs/{job_id}/files/{name}", {
      params: { path: { ...jobPath(gameId, jobId), name } },
      parseAs: "blob",
    }),
  );
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}
