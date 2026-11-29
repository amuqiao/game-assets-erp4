// S1–S3, S6–S11 (ADR-0040 §2.6, ADR-0017): listing, reading, creating (with `validate_only`), replacing, deleting,
// pausing, resuming and triggering schedules, and their rings. The behaviour arrives with M5 2A: the routes are the
// contract (roadmap M5 step 1).
import { JobSchema } from "@erp4/jobs";
import {
  clientHeaders,
  customMethodPath,
  defineRoute,
  type ModuleRoute,
  pageOf,
  problemResponses,
  ValidationPassed,
  validateOnlyResponses,
} from "@erp4/platform";
import { z } from "zod";
import { Schedule, ScheduleInput, ScheduleRun } from "../contract/schemas.ts";
import { ScheduleListQuery, ScheduleRunListQuery, triggerHeaders, ValidateOnlyQuery } from "./schemas.ts";

const TAG = "schedules";
const SCHEDULES = "/api/games/:game_id/schedules";
const gameParams = z.strictObject({ game_id: z.string() });
const scheduleParams = z.strictObject({ game_id: z.string(), schedule_id: z.string() });

function notImplemented(block: string): never {
  throw new Error(`Not implemented: M5 ${block}`);
}

export function schedulesRoutes(): ModuleRoute[] {
  return [
    defineRoute({
      method: "GET",
      url: SCHEDULES,
      schema: {
        operationId: "listSchedules",
        tags: [TAG],
        summary: "定时生产列表（缺省不含已完成；系统定时带健康）",
        params: gameParams,
        querystring: ScheduleListQuery,
        response: { 200: pageOf(Schedule).meta({ id: "SchedulePage" }), ...problemResponses(404) },
      },
      handler: async () => notImplemented("2A"),
    }),
    defineRoute({
      method: "POST",
      url: SCHEDULES,
      schema: {
        operationId: "createSchedule",
        tags: [TAG],
        summary: "新建定时；validate_only=true 只做定义检查（不落库）",
        params: gameParams,
        querystring: ValidateOnlyQuery,
        headers: clientHeaders,
        body: ScheduleInput,
        response: {
          ...validateOnlyResponses({ check: ValidationPassed, status: 201, result: Schedule }),
          ...problemResponses(404, 422),
        },
      },
      handler: async () => notImplemented("2A"),
    }),
    defineRoute({
      method: "GET",
      url: `${SCHEDULES}/:schedule_id`,
      schema: {
        operationId: "getSchedule",
        tags: [TAG],
        summary: "定时详情",
        params: scheduleParams,
        response: { 200: Schedule, ...problemResponses(404) },
      },
      handler: async () => notImplemented("2A"),
    }),
    defineRoute({
      method: "PUT",
      url: `${SCHEDULES}/:schedule_id`,
      schema: {
        operationId: "replaceSchedule",
        tags: [TAG],
        summary: "修改定时（整体替换）；validate_only=true 只做定义检查",
        params: scheduleParams,
        querystring: ValidateOnlyQuery,
        headers: clientHeaders,
        body: ScheduleInput,
        response: {
          200: {
            description: "修改后的定时，或 validate_only=true 的检查结果（ok: true）",
            content: {
              "application/json": { schema: z.union([ValidationPassed, Schedule]).meta({ unionOneOf: true }) },
            },
          },
          ...problemResponses(404, 409, 422),
        },
      },
      handler: async () => notImplemented("2A"),
    }),
    defineRoute({
      method: "DELETE",
      url: `${SCHEDULES}/:schedule_id`,
      schema: {
        operationId: "deleteSchedule",
        tags: [TAG],
        summary: "删除定时（响铃记录随之删除）",
        params: scheduleParams,
        headers: clientHeaders,
        response: { 204: { description: "已删除" }, ...problemResponses(404, 409) },
      },
      handler: async () => notImplemented("2A"),
    }),
    defineRoute({
      method: "POST",
      url: customMethodPath(SCHEDULES, "schedule_id", "pause"),
      schema: {
        operationId: "pauseSchedule",
        tags: [TAG],
        summary: "暂停",
        params: scheduleParams,
        headers: clientHeaders,
        response: { 200: Schedule, ...problemResponses(404, 409) },
      },
      handler: async () => notImplemented("2A"),
    }),
    defineRoute({
      method: "POST",
      url: customMethodPath(SCHEDULES, "schedule_id", "resume"),
      schema: {
        operationId: "resumeSchedule",
        tags: [TAG],
        summary: "恢复（清零连续失败计数）",
        params: scheduleParams,
        headers: clientHeaders,
        response: { 200: Schedule, ...problemResponses(404, 409, 422) },
      },
      handler: async () => notImplemented("2A"),
    }),
    defineRoute({
      method: "POST",
      url: customMethodPath(SCHEDULES, "schedule_id", "trigger"),
      schema: {
        operationId: "triggerSchedule",
        tags: [TAG],
        summary: "立即执行一次（不查条件与不叠加、不计连续失败；暂停中也允许）",
        params: scheduleParams,
        headers: triggerHeaders,
        response: {
          200: {
            description: "同一幂等键的重放（带 Idempotency-Replayed）",
            content: { "application/json": { schema: JobSchema } },
          },
          202: { description: "已受理", content: { "application/json": { schema: JobSchema } } },
          ...problemResponses(404, 409, 422),
        },
      },
      handler: async () => notImplemented("2A"),
    }),
    defineRoute({
      method: "GET",
      url: `${SCHEDULES}/:schedule_id/runs`,
      schema: {
        operationId: "listScheduleRuns",
        tags: [TAG],
        summary: "响铃记录",
        params: scheduleParams,
        querystring: ScheduleRunListQuery,
        response: { 200: pageOf(ScheduleRun).meta({ id: "ScheduleRunPage" }), ...problemResponses(404) },
      },
      handler: async () => notImplemented("2A"),
    }),
  ];
}
