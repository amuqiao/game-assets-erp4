// The Job user interface (ADR-0040 §2.2): J1 list, J2 one Job, J3 submit (with `validate_only` and `Idempotency-Key`),
// J5 retry, J6 cancel and J11 attempts. Served here, not by the engine package: a Job shows its first output as an
// `ItemSummary` and submission checks items, both business the engine must not know (ADR-0012 §2). Contract first
// (M2 step 1): every handler answers NOT_IMPLEMENTED until M2 step 3.
import { JobStateSchema, JobVisibilitySchema, RefKindSchema } from "@erp4/jobs";
import {
  AppError,
  arrayParam,
  booleanParam,
  clientHeaders,
  customMethodPath,
  defineRoute,
  type ModuleRoute,
  ObjectKindSchema,
  pageOf,
  pageParams,
  problemResponses,
  RequestSourceSchema,
  ScopeSchema,
  sortParam,
  ValidationPassed,
  validateOnlyParam,
} from "@erp4/platform";
import { z } from "zod";
import { Job, JobAttempt, JobRetry, JobSubmission } from "./schemas.ts";

const TAG = "jobs";
const JOBS = "/api/games/:game_id/jobs";
const gameParams = z.strictObject({ game_id: z.string() });
const jobParams = z.strictObject({ game_id: z.string(), job_id: z.string() });
const dateTime = z.iso.datetime();

/** J1 filters (ADR-0040 §2.2): repeated parameters are arrays; `visibility` defaults to PUBLIC only. */
const JobListQuery = z.strictObject({
  scope: ScopeSchema.default("GAME"),
  type: arrayParam(z.string()).optional(),
  visibility: arrayParam(JobVisibilitySchema).default(["PUBLIC"]),
  state: arrayParam(JobStateSchema).optional(),
  source: arrayParam(RequestSourceSchema).optional(),
  root_only: booleanParam().optional(),
  parent_job_id: z.string().optional(),
  root_job_id: z.string().optional(),
  handled: booleanParam().optional(),
  target_kind: ObjectKindSchema.optional(),
  target_id: z.string().optional(),
  target_action: z.string().optional(),
  input_ref_kind: RefKindSchema.optional(),
  input_ref_id: z.string().optional(),
  output_ref_kind: RefKindSchema.optional(),
  output_ref_id: z.string().optional(),
  source_ref_id: z.string().optional(),
  created_at_from: dateTime.optional(),
  created_at_to: dateTime.optional(),
  finished_at_from: dateTime.optional(),
  finished_at_to: dateTime.optional(),
  /** A short-code suffix of the Job id. */
  q: z.string().optional(),
  sort: sortParam(["created_at", "started_at", "finished_at"]).optional(),
  ...pageParams,
});

/** `POST /jobs` takes an optional idempotency key besides `X-Client` (ignored with `validate_only`). */
const submitHeaders = clientHeaders.extend({ "idempotency-key": z.string().min(1).max(255).optional() });

/** Until M2 step 3: the route is declared, its use case is not. */
async function notImplemented(): Promise<never> {
  throw new AppError("NOT_IMPLEMENTED");
}

export function jobRoutes(): ModuleRoute[] {
  return [
    defineRoute({
      method: "GET",
      url: JOBS,
      schema: {
        operationId: "listJobs",
        tags: [TAG],
        summary: "生产记录：按状态、类型、来源、树、对象、引用与时间筛选",
        params: gameParams,
        querystring: JobListQuery,
        response: { 200: pageOf(Job).meta({ id: "JobPage" }), ...problemResponses(404) },
      },
      handler: notImplemented,
    }),
    defineRoute({
      method: "POST",
      url: JOBS,
      schema: {
        operationId: "submitJob",
        tags: [TAG],
        summary: "新建生产；validate_only=true 只做受理的校验段（不落库、不入队、忽略幂等键）",
        params: gameParams,
        querystring: z.strictObject({ validate_only: validateOnlyParam }),
        headers: submitHeaders,
        body: JobSubmission,
        response: {
          200: {
            description:
              "validate_only=true 的检查结果（ok: true），或同一幂等键与参数的重放（Job，带 Idempotency-Replayed）",
            content: {
              "application/json": { schema: z.union([ValidationPassed, Job]).meta({ unionOneOf: true }) },
            },
          },
          202: { description: "已受理", content: { "application/json": { schema: Job } } },
          ...problemResponses(404, 409, 422),
        },
      },
      handler: notImplemented,
    }),
    defineRoute({
      method: "GET",
      url: `${JOBS}/:job_id`,
      schema: {
        operationId: "getJob",
        tags: [TAG],
        summary: "Job 详情",
        params: jobParams,
        response: { 200: Job, ...problemResponses(404) },
      },
      handler: notImplemented,
    }),
    defineRoute({
      method: "POST",
      url: customMethodPath(JOBS, "job_id", "retry"),
      schema: {
        operationId: "retryJob",
        tags: [TAG],
        summary: "人工重试（可指定失败链上的节点，落到失败的根，尝试号 +1）",
        params: jobParams,
        headers: clientHeaders,
        body: JobRetry,
        response: {
          202: { description: "根 Job 的新尝试已受理", content: { "application/json": { schema: Job } } },
          ...problemResponses(404, 409, 422),
        },
      },
      handler: notImplemented,
    }),
    defineRoute({
      method: "POST",
      url: customMethodPath(JOBS, "job_id", "cancel"),
      schema: {
        operationId: "cancelJob",
        tags: [TAG],
        summary: "取消（只能取消根，沿树递归）",
        params: jobParams,
        headers: clientHeaders,
        response: { 200: Job, ...problemResponses(404, 409) },
      },
      handler: notImplemented,
    }),
    defineRoute({
      method: "GET",
      url: `${JOBS}/:job_id/attempts`,
      schema: {
        operationId: "listJobAttempts",
        tags: [TAG],
        summary: "尝试与步骤时间线（按尝试号升序）",
        params: jobParams,
        querystring: z.strictObject(pageParams),
        response: { 200: pageOf(JobAttempt).meta({ id: "JobAttemptPage" }), ...problemResponses(404) },
      },
      handler: notImplemented,
    }),
  ];
}
