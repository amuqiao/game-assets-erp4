// S1–S3, S6–S11 (ADR-0040 §2.6, ADR-0017): listing, reading, creating (with `validate_only`), replacing, deleting,
// pausing, resuming and triggering schedules, and their rings. Routes parse, refuse an unknown game before opening a
// transaction, open it and call the use cases; `:trigger` answers 202 + Job, a same-key replay 200 +
// `Idempotency-Replayed`.
import { JobSchema, type JobView, jobBody } from "@erp4/jobs";
import {
  clientHeaders,
  customMethodPath,
  type Database,
  defineRoute,
  type ModuleRoute,
  type Page,
  pageOf,
  problemResponses,
  type Tx,
  VALIDATION_PASSED,
  ValidationPassed,
} from "@erp4/platform";
import { z } from "zod";
import { Schedule, ScheduleInput, ScheduleRun } from "../contract/schemas.ts";
import { ScheduleListQuery, ScheduleRunListQuery, triggerHeaders, ValidateOnlyQuery } from "./schemas.ts";

type ScheduleBody = z.output<typeof Schedule>;
type ScheduleInputBody = z.output<typeof ScheduleInput>;

/** The use cases the routes call (bound to the store by module.ts; http tests pass fakes). */
export interface SchedulesUseCases {
  /** Throws GAME_NOT_FOUND before any transaction is opened. */
  requireGame(gameId: string): void;
  list(tx: Tx, gameId: string, query: z.output<typeof ScheduleListQuery>): Promise<Page<ScheduleBody>>;
  get(tx: Tx, gameId: string, scheduleId: string): Promise<ScheduleBody>;
  create(
    tx: Tx,
    gameId: string,
    body: ScheduleInputBody,
    validateOnly: boolean,
  ): Promise<{ kind: "CHECKED" } | { kind: "WRITTEN"; schedule: ScheduleBody }>;
  replace(
    tx: Tx,
    gameId: string,
    scheduleId: string,
    body: ScheduleInputBody,
    validateOnly: boolean,
  ): Promise<{ kind: "CHECKED" } | { kind: "WRITTEN"; schedule: ScheduleBody }>;
  remove(tx: Tx, gameId: string, scheduleId: string): Promise<void>;
  pause(tx: Tx, gameId: string, scheduleId: string): Promise<ScheduleBody>;
  resume(tx: Tx, gameId: string, scheduleId: string): Promise<ScheduleBody>;
  trigger(
    tx: Tx,
    gameId: string,
    scheduleId: string,
    idempotencyKey: string | undefined,
  ): Promise<{ job: JobView; replayed: boolean }>;
  runs(
    tx: Tx,
    gameId: string,
    scheduleId: string,
    query: z.output<typeof ScheduleRunListQuery>,
  ): Promise<Page<z.output<typeof ScheduleRun>>>;
}

export interface SchedulesRouteDeps {
  readonly database: Pick<Database, "transaction">;
  readonly useCases: SchedulesUseCases;
}

const TAG = "schedules";
const SCHEDULES = "/api/games/:game_id/schedules";
const gameParams = z.strictObject({ game_id: z.string() });
const scheduleParams = z.strictObject({ game_id: z.string(), schedule_id: z.string() });

export function schedulesRoutes(deps: SchedulesRouteDeps): ModuleRoute[] {
  const { database, useCases } = deps;
  /** Refuses an unknown game, then runs `work` in one transaction. */
  const run = <T>(gameId: string, work: (tx: Tx) => Promise<T>): Promise<T> => {
    useCases.requireGame(gameId);
    return database.transaction(work);
  };
  const location = (gameId: string, scheduleId: string) => `/api/games/${gameId}/schedules/${scheduleId}`;
  const jobLocation = (gameId: string, jobId: string) => `/api/games/${gameId}/jobs/${jobId}`;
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
      handler: async (request) =>
        run(request.params.game_id, (tx) => useCases.list(tx, request.params.game_id, request.query)),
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
          // validateOnlyResponses({ check: ValidationPassed, status: 201, result: Schedule }), spelled out: the spread
          // intersection loses the handler's request types.
          200: ValidationPassed,
          201: Schedule,
          ...problemResponses(404, 422),
        },
      },
      handler: async (request, reply) => {
        const gameId = request.params.game_id;
        const outcome = await run(gameId, (tx) =>
          useCases.create(tx, gameId, request.body, request.query.validate_only),
        );
        if (outcome.kind === "CHECKED") return reply.code(200).send(VALIDATION_PASSED);
        return reply.code(201).header("location", location(gameId, outcome.schedule.id)).send(outcome.schedule);
      },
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
      handler: async (request) => {
        const { game_id, schedule_id } = request.params;
        return run(game_id, (tx) => useCases.get(tx, game_id, schedule_id));
      },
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
      handler: async (request) => {
        const { game_id, schedule_id } = request.params;
        const outcome = await run(game_id, (tx) =>
          useCases.replace(tx, game_id, schedule_id, request.body, request.query.validate_only),
        );
        return outcome.kind === "CHECKED" ? VALIDATION_PASSED : outcome.schedule;
      },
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
      handler: async (request, reply) => {
        const { game_id, schedule_id } = request.params;
        await run(game_id, (tx) => useCases.remove(tx, game_id, schedule_id));
        return reply.code(204).send();
      },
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
      handler: async (request) => {
        const { game_id, schedule_id } = request.params;
        return run(game_id, (tx) => useCases.pause(tx, game_id, schedule_id));
      },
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
      handler: async (request) => {
        const { game_id, schedule_id } = request.params;
        return run(game_id, (tx) => useCases.resume(tx, game_id, schedule_id));
      },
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
      handler: async (request, reply) => {
        const { game_id, schedule_id } = request.params;
        const triggered = await run(game_id, (tx) =>
          useCases.trigger(tx, game_id, schedule_id, request.headers["idempotency-key"]),
        );
        const body = jobBody(triggered.job);
        reply.header("location", jobLocation(game_id, body.id));
        if (triggered.replayed) return reply.code(200).header("idempotency-replayed", "true").send(body);
        return reply.code(202).send(body);
      },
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
      handler: async (request) => {
        const { game_id, schedule_id } = request.params;
        return run(game_id, (tx) => useCases.runs(tx, game_id, schedule_id, request.query));
      },
    }),
  ];
}
