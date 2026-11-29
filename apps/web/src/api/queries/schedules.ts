// Schedules (ADR-0017, ADR-0040 §2.6): the game's schedules (S1) read whole — they are registry-like data the page
// filters locally (ADR-0034 §1), so every state is asked for, DONE included; one schedule (S2) and its rings (S11);
// pause (S8), resume (S9), trigger once (S10, a Job) and delete (S7). Creating one (S3) and replacing one whole (S6,
// 修改; no `If-Match`, last write wins) come from 新建生产's 执行方式, with `validate_only=true` as the check before
// saving (the rule, the Job and its parameters, the condition — the server is the judge, ADR-0033). A change rereads the game's schedules and, for a trigger, its jobs. Query keys
// follow `[game_id, resource, params]`.
import type { components, operations } from "@erp4/api-types";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, expectEmpty, unwrap } from "../client.ts";

type Schemas = components["schemas"];
export type Schedule = Schemas["Schedule"];
export type ScheduleInput = Schemas["ScheduleInput"];
export type ScheduleRun = Schemas["ScheduleRun"];
export type ScheduleState = Schemas["ScheduleState"];
export type ScheduleRunQuery = NonNullable<operations["listScheduleRuns"]["parameters"]["query"]>;

const CLIENT = { "x-client": "WORKBENCH" as const };
const ALL_STATES: ScheduleState[] = ["ACTIVE", "PAUSED", "EXPIRED", "DONE"];
const WHOLE = { scope: "GAME", state: ALL_STATES, sort: ["name"], page: 1, page_size: 200 } as const;

const schedulePath = (gameId: string, scheduleId: string) => ({ game_id: gameId, schedule_id: scheduleId });

/** S1: every schedule of the game, whatever its state (the page hides DONE by default itself). */
export const useSchedules = (gameId: string) =>
  useQuery({
    queryKey: [gameId, "schedules", WHOLE],
    queryFn: async () =>
      unwrap(
        await api.GET("/api/games/{game_id}/schedules", {
          params: { path: { game_id: gameId }, query: { ...WHOLE, state: [...ALL_STATES], sort: [...WHOLE.sort] } },
        }),
      ),
  });

export type ScheduleListQuery = NonNullable<operations["listSchedules"]["parameters"]["query"]>;

/** 按更窄的条件读 S1：首页的暂停数、系统状态的平台级系统定时。 */
export const useScheduleList = (gameId: string, query: ScheduleListQuery) =>
  useQuery({
    queryKey: [gameId, "schedules", query],
    queryFn: async () =>
      unwrap(await api.GET("/api/games/{game_id}/schedules", { params: { path: { game_id: gameId }, query } })),
  });

/** S2: one schedule (none asked while `scheduleId` is undefined). */
export const useSchedule = (gameId: string, scheduleId: string | undefined) =>
  useQuery({
    queryKey: [gameId, "schedule", scheduleId],
    queryFn: async () =>
      unwrap(
        await api.GET("/api/games/{game_id}/schedules/{schedule_id}", {
          params: { path: schedulePath(gameId, scheduleId as string) },
        }),
      ),
    enabled: scheduleId !== undefined,
  });

/** S11: one page of the schedule's rings, newest first. */
export const useScheduleRuns = (gameId: string, scheduleId: string, query: ScheduleRunQuery) =>
  useQuery({
    queryKey: [gameId, "schedule-runs", scheduleId, query],
    queryFn: async () =>
      unwrap(
        await api.GET("/api/games/{game_id}/schedules/{schedule_id}/runs", {
          params: { path: schedulePath(gameId, scheduleId), query },
        }),
      ),
    placeholderData: keepPreviousData,
  });

/** Rereads what a schedule action changes: the list, the schedule and its rings. */
const reread = (client: ReturnType<typeof useQueryClient>, gameId: string) =>
  Promise.all(
    ["schedules", "schedule", "schedule-runs"].map((resource) =>
      client.invalidateQueries({ queryKey: [gameId, resource] }),
    ),
  );

/** S8 / S9: pauses or resumes the schedule. */
export function useToggleSchedule(gameId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ scheduleId, to }: { scheduleId: string; to: "pause" | "resume" }) =>
      unwrap(
        to === "pause"
          ? await api.POST("/api/games/{game_id}/schedules/{schedule_id}:pause", {
              params: { path: schedulePath(gameId, scheduleId), header: CLIENT },
            })
          : await api.POST("/api/games/{game_id}/schedules/{schedule_id}:resume", {
              params: { path: schedulePath(gameId, scheduleId), header: CLIENT },
            }),
      ),
    onSuccess: () => reread(client, gameId),
  });
}

/** S10: submits the schedule's Job once now (a manual ring); answers with the Job. */
export function useTriggerSchedule(gameId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (scheduleId: string) =>
      unwrap(
        await api.POST("/api/games/{game_id}/schedules/{schedule_id}:trigger", {
          params: { path: schedulePath(gameId, scheduleId), header: CLIENT },
        }),
      ),
    onSuccess: () => Promise.all([reread(client, gameId), client.invalidateQueries({ queryKey: [gameId, "jobs"] })]),
  });
}

/** S7: deletes the schedule with its rings (its Jobs stay). */
export function useDeleteSchedule(gameId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (scheduleId: string) =>
      expectEmpty(
        await api.DELETE("/api/games/{game_id}/schedules/{schedule_id}", {
          params: { path: schedulePath(gameId, scheduleId), header: CLIENT },
        }),
      ),
    onSuccess: () => client.invalidateQueries({ queryKey: [gameId, "schedules"] }),
  });
}

/**
 * S3 (a new schedule) or S6 (replacing `scheduleId`) with `validate_only=true`: resolves when the schedule would be
 * saved, throws the problem otherwise.
 */
export async function validateSchedule(gameId: string, input: ScheduleInput, scheduleId?: string): Promise<void> {
  const query = { validate_only: true };
  const data = unwrap(
    scheduleId === undefined
      ? await api.POST("/api/games/{game_id}/schedules", {
          params: { path: { game_id: gameId }, header: CLIENT, query },
          body: input,
        })
      : await api.PUT("/api/games/{game_id}/schedules/{schedule_id}", {
          params: { path: schedulePath(gameId, scheduleId), header: CLIENT, query },
          body: input,
        }),
  );
  if (!("ok" in data)) throw new Error("validate_only answered with a schedule");
}

/** S3: creates the schedule (no idempotency key: creating twice makes two, so the form sends once per click). */
export function useCreateSchedule(gameId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (input: ScheduleInput): Promise<Schedule> => {
      const data = unwrap(
        await api.POST("/api/games/{game_id}/schedules", {
          params: { path: { game_id: gameId }, header: CLIENT },
          body: input,
        }),
      );
      if ("ok" in data) throw new Error("create answered with a check result");
      return data;
    },
    onSuccess: () => client.invalidateQueries({ queryKey: [gameId, "schedules"] }),
  });
}

/** S6: replaces the schedule whole (修改, the same form as creating). */
export function useReplaceSchedule(gameId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ scheduleId, input }: { scheduleId: string; input: ScheduleInput }): Promise<Schedule> => {
      const data = unwrap(
        await api.PUT("/api/games/{game_id}/schedules/{schedule_id}", {
          params: { path: schedulePath(gameId, scheduleId), header: CLIENT },
          body: input,
        }),
      );
      if ("ok" in data) throw new Error("replace answered with a check result");
      return data;
    },
    onSuccess: () => reread(client, gameId),
  });
}
