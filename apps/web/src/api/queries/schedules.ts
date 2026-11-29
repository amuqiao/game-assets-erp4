// Schedules (ADR-0017, ADR-0040 §2.6): creating one from 新建生产's 执行方式 (S3), with `validate_only=true` as the check
// before it is created (the rule, the Job and its parameters, the condition — the server is the judge, ADR-0033). The
// schedule list and detail (S1, S2, S6–S11) belong to 定时生产. Query keys follow `[game_id, resource, params]`.
import type { components } from "@erp4/api-types";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "../client.ts";

type Schemas = components["schemas"];
export type Schedule = Schemas["Schedule"];
export type ScheduleInput = Schemas["ScheduleInput"];

const CLIENT = { "x-client": "WORKBENCH" as const };

/** S3 with `validate_only=true`: resolves when the schedule would be created, throws the problem otherwise. */
export async function validateSchedule(gameId: string, input: ScheduleInput): Promise<void> {
  const data = unwrap(
    await api.POST("/api/games/{game_id}/schedules", {
      params: { path: { game_id: gameId }, header: CLIENT, query: { validate_only: true } },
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
