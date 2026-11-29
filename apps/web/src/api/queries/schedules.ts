// Schedules (ADR-0017, ADR-0040 §2.6): the game's schedules (S1) read whole — they are registry-like data the page
// filters locally (ADR-0034 §1), so every state is asked for, DONE included; one schedule (S2) and its rings (S11);
// pause (S8), resume (S9), trigger once (S10, a Job) and delete (S7). Creating and replacing a schedule (S3, S6) belong
// to 新建生产's execution mode. A change rereads the game's schedules and, for a trigger, its jobs.
import type { components, operations } from "@erp4/api-types";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, expectEmpty, unwrap } from "../client.ts";

type Schemas = components["schemas"];
export type Schedule = Schemas["Schedule"];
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

/** S2: one schedule. */
export const useSchedule = (gameId: string, scheduleId: string) =>
  useQuery({
    queryKey: [gameId, "schedule", scheduleId],
    queryFn: async () =>
      unwrap(
        await api.GET("/api/games/{game_id}/schedules/{schedule_id}", {
          params: { path: schedulePath(gameId, scheduleId) },
        }),
      ),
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
