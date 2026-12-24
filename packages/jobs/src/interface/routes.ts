// The platform's Job interface (ADR-0012 §2, ADR-0040 §2.2): J1 list, J2 one Job, J3 submit (`validate_only`,
// `Idempotency-Key`), J5 retry, J6 cancel, J7 the handled mark, J8 / J9 batch retry and cancel (one transaction, one
// savepoint per Job, 207; the workflows are canceled after the commit), J11 attempts and J12 a temporary file, generic over every registered type
// (as Kiln's host mounts one `jobs_router` with all types). Routes parse, check the game and open transactions; the engine decides, and the
// business checks of a type run in its admission hook.
import {
  AppError,
  arrayParam,
  BATCH_LIMIT,
  BatchResult,
  batchItems,
  batchResults,
  booleanParam,
  checkBatchLimit,
  clientHeaders,
  collectionMethodPath,
  customMethodPath,
  type Database,
  defineRoute,
  type ErrorRegistry,
  type FrozenRegistry,
  idempotencyKeyHeader,
  type ModuleRoute,
  ObjectKindSchema,
  pageOf,
  pageParams,
  problemResponses,
  type RequestSource,
  RequestSourceSchema,
  requireContext,
  ScopeSchema,
  sortParam,
  type Tx,
  VALIDATION_PASSED,
  ValidationPassed,
  validateOnlyParam,
} from "@erp4/platform";
import { z } from "zod";
import type { SubmitRequest } from "../application/admission.ts";
import { executionTopology } from "../application/execution-topology.ts";
import type { AttemptView, JobView, StepView } from "../application/queries.ts";
import { JobStateSchema, JobVisibilitySchema, RefKindSchema } from "../contract/schemas.ts";
import type { JobEngine } from "../engine.ts";
import type { JobFilter, JobSort, JobSortKey } from "../infrastructure/store.ts";
import { attachmentDisposition } from "./disposition.ts";
import { Binary, Job, JobAttempt, JobRetry, JobSubmission } from "./schemas.ts";

const TAG = "jobs";
const JOBS = "/api/games/:game_id/jobs";
const gameParams = z.strictObject({ game_id: z.string() });
const jobParams = z.strictObject({ game_id: z.string(), job_id: z.string() });
const fileParams = z.strictObject({ game_id: z.string(), job_id: z.string(), name: z.string() });
const dateTime = z.iso.datetime();

/** J1 filters (ADR-0040 §2.2): repeated parameters are arrays; `visibility` defaults to PUBLIC only. */
const JobListQuery = z.strictObject({
  scope: ScopeSchema.default("GAME"),
  type: arrayParam(z.string()).optional(),
  visibility: arrayParam(JobVisibilitySchema).default(["PUBLIC"]),
  state: arrayParam(JobStateSchema).optional(),
  source: arrayParam(RequestSourceSchema).optional(),
  output_type: z.string().min(1).optional(),
  output_type_known: booleanParam().optional(),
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
const submitHeaders = clientHeaders.extend({ "idempotency-key": idempotencyKeyHeader });

const MERGE_PATCH = "application/merge-patch+json";

/** J7: the one writable field of a Job (ADR-0040 §2.2). */
const JobPatch = z.strictObject({ handled: z.boolean() }).meta({ id: "JobPatch" });

/** J8 / J9: the Jobs of one batch (1–200, ADR-0009 §4). */
const JobBatch = z.strictObject({ job_ids: batchItems(z.string(), BATCH_LIMIT) }).meta({ id: "JobBatch" });

/** What the routes use: the engine (frozen by the host before the first request) and the frozen registry. */
export interface JobRouteDeps {
  readonly engine: Pick<
    JobEngine,
    | "types"
    | "validate"
    | "admit"
    | "readJob"
    | "listJobs"
    | "readAttempts"
    | "attemptSteps"
    | "cancel"
    | "retry"
    | "retryEach"
    | "cancelEach"
    | "cancelWorkflows"
    | "setHandled"
    | "openFile"
  >;
  readonly database: Pick<Database, "transaction">;
  readonly registry: Pick<FrozenRegistry, "game" | "games">;
  /** Maps the failed items of a batch to their problems (207). */
  readonly errors: ErrorRegistry;
}

type JobBody = z.output<typeof Job>;
const iso = (date: Date) => date.toISOString();
const isoOrNull = (date: Date | null) => (date === null ? null : date.toISOString());

/** A Job view as the resource (ADR-0040 §2.2). */
export function jobBody(view: JobView): JobBody {
  return {
    id: view.id,
    type: view.type,
    state: view.state,
    source: view.source as RequestSource,
    source_ref: view.source_ref,
    parent_job_id: view.parent_job_id,
    root_job_id: view.root_job_id,
    call_key: view.call_key,
    child_count: view.child_count,
    target: view.target,
    params: view.params as Record<string, unknown>,
    basis: view.basis,
    inputs: [...view.inputs],
    outputs: {
      count: view.outputs.count,
      first:
        view.outputs.first === null
          ? null
          : {
              ref_kind: view.outputs.first.ref_kind as z.output<typeof RefKindSchema>,
              ref_id: view.outputs.first.ref_id,
            },
    },
    result: view.result,
    failure: view.failure,
    attempt: view.attempt,
    progress: view.progress,
    cost: view.cost === null ? null : { status: view.cost.status, micros: { ...view.cost.micros } },
    priority: view.priority,
    idempotency_key: view.idempotency_key,
    handled: view.handled,
    created_at: iso(view.created_at),
    started_at: isoOrNull(view.started_at),
    finished_at: isoOrNull(view.finished_at),
    actions: view.actions,
  };
}

function attemptBody(attempt: AttemptView, steps: readonly StepView[]): z.output<typeof JobAttempt> {
  const topology = executionTopology(steps);
  return {
    attempt: attempt.attempt,
    state: attempt.state,
    started_at: isoOrNull(attempt.started_at),
    finished_at: isoOrNull(attempt.finished_at),
    failure: attempt.failure,
    cost: attempt.cost === null ? null : { status: attempt.cost.status, micros: { ...attempt.cost.micros } },
    topology: { nodes: [...topology.nodes], edges: [...topology.edges] },
    steps: steps.map((step) => ({
      name: step.name,
      ...(step.system_title === undefined ? {} : { system_title: step.system_title }),
      state: step.state,
      started_at: iso(step.started_at),
      finished_at: isoOrNull(step.finished_at),
      error: step.error,
    })),
  };
}

function sortOf(values: readonly string[] | undefined): JobSort[] {
  return (values ?? []).map((value) =>
    value.startsWith("-")
      ? { key: value.slice(1) as JobSortKey, desc: true }
      : { key: value as JobSortKey, desc: false },
  );
}

/** A reference filter is a pair: kind and id together or neither (ADR-0040 J1). */
function refPair(kind: string | undefined, id: string | undefined, name: "input" | "output") {
  if (kind === undefined && id === undefined) return undefined;
  if (kind === undefined || id === undefined)
    throw new AppError("INVALID_REQUEST", {
      errors: [
        {
          pointer: `/query/${name}_ref_${kind === undefined ? "kind" : "id"}`,
          code: "REQUIRED",
          message: `${name}_ref_kind 与 ${name}_ref_id 须同时给出`,
        },
      ],
    });
  return { kind, id };
}

export function jobRoutes(deps: JobRouteDeps): ModuleRoute[] {
  const { engine, database, registry, errors } = deps;

  const requireGame = (gameId: string): string => {
    if (registry.game(gameId) === undefined) throw new AppError("GAME_NOT_FOUND", { detail: gameId });
    return gameId;
  };

  /** A game's own types and the platform modules' types (those no game declares) can be submitted under a game. */
  const requireSubmittable = (gameId: string, type: string): void => {
    const owner = registry.games.find((g) => g.jobs.some((j) => j.type === type));
    if (owner !== undefined && owner.id !== gameId) throw new AppError("JOB_TYPE_NOT_FOUND", { detail: type });
  };

  /** The Job if it belongs to this game (or to the platform scope); NOT_FOUND otherwise. */
  const jobIn = async (tx: Tx, gameId: string, jobId: string): Promise<JobView> => {
    const view = await engine.readJob(tx, jobId);
    if (view === undefined || (view.game_id !== null && view.game_id !== gameId))
      throw new AppError("NOT_FOUND", { detail: `Job ${jobId}` });
    return view;
  };

  const location = (gameId: string, jobId: string) => `/api/games/${gameId}/jobs/${jobId}`;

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
        response: { 200: pageOf(Job).meta({ id: "JobPage" }), ...problemResponses(400, 404) },
      },
      handler: async (request) => {
        const gameId = requireGame(request.params.game_id);
        const q = request.query;
        const input = refPair(q.input_ref_kind, q.input_ref_id, "input");
        const output = refPair(q.output_ref_kind, q.output_ref_id, "output");
        const internal = engine
          .types()
          .filter((t) => t.visibility === "INTERNAL")
          .map((t) => t.type);
        const visibility = new Set(q.visibility);
        // Types no longer registered count as public.
        const byVisibility: Pick<JobFilter, "types" | "exclude_types"> =
          visibility.has("PUBLIC") && visibility.has("INTERNAL")
            ? {}
            : visibility.has("INTERNAL")
              ? { types: internal }
              : { exclude_types: internal };
        const types =
          q.type === undefined
            ? byVisibility.types
            : byVisibility.types === undefined
              ? q.type
              : q.type.filter((t) => byVisibility.types?.includes(t));
        const filter: JobFilter = {
          game_id: q.scope === "PLATFORM" ? null : gameId,
          ...(types === undefined ? {} : { types }),
          ...(byVisibility.exclude_types === undefined ? {} : { exclude_types: byVisibility.exclude_types }),
          ...(q.state === undefined ? {} : { states: q.state }),
          ...(q.source === undefined ? {} : { sources: q.source }),
          ...(q.output_type === undefined ? {} : { output_type: q.output_type }),
          ...(q.output_type_known === undefined ? {} : { output_type_known: q.output_type_known }),
          ...(q.root_only === undefined ? {} : { root_only: q.root_only }),
          ...(q.parent_job_id === undefined ? {} : { parent_job_id: q.parent_job_id }),
          ...(q.root_job_id === undefined ? {} : { root_job_id: q.root_job_id }),
          ...(q.handled === undefined ? {} : { handled: q.handled }),
          ...(q.target_kind === undefined ? {} : { target_kind: q.target_kind }),
          ...(q.target_id === undefined ? {} : { target_id: q.target_id }),
          ...(q.target_action === undefined ? {} : { target_action: q.target_action }),
          ...(input === undefined ? {} : { input_ref: input }),
          ...(output === undefined ? {} : { output_ref: output }),
          ...(q.source_ref_id === undefined ? {} : { source_ref_id: q.source_ref_id }),
          ...(q.created_at_from === undefined ? {} : { created_at_from: new Date(q.created_at_from) }),
          ...(q.created_at_to === undefined ? {} : { created_at_to: new Date(q.created_at_to) }),
          ...(q.finished_at_from === undefined ? {} : { finished_at_from: new Date(q.finished_at_from) }),
          ...(q.finished_at_to === undefined ? {} : { finished_at_to: new Date(q.finished_at_to) }),
          ...(q.q === undefined ? {} : { id_suffix: q.q.toLowerCase() }),
        };
        const page = await database.transaction((tx) =>
          engine.listJobs(tx, filter, sortOf(q.sort), {
            offset: (q.page - 1) * q.page_size,
            limit: q.page_size,
          }),
        );
        return { items: page.items.map(jobBody), total: page.total, page: q.page, page_size: q.page_size };
      },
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
      handler: async (request, reply) => {
        const gameId = requireGame(request.params.game_id);
        const body = request.body;
        requireSubmittable(gameId, body.type);
        const context = requireContext();
        if (context.source === undefined) throw new Error("A write request runs without a source");
        const key = request.headers["idempotency-key"];
        const submission: SubmitRequest = {
          game_id: gameId,
          type: body.type,
          params: body.params,
          priority: body.priority,
          source: context.source,
          request_id: context.request_id,
          ...(key === undefined ? {} : { idempotency_key: key }),
        };
        if (request.query.validate_only) {
          await database.transaction((tx) => engine.validate(tx, submission));
          return reply.code(200).send(VALIDATION_PASSED);
        }
        const { view, replayed } = await database.transaction(async (tx) => {
          const admitted = await engine.admit(tx, submission);
          return { view: await jobIn(tx, gameId, admitted.job.id), replayed: admitted.replayed };
        });
        reply.header("location", location(gameId, view.id));
        if (replayed) return reply.code(200).header("idempotency-replayed", "true").send(jobBody(view));
        return reply.code(202).send(jobBody(view));
      },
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
      handler: async (request) => {
        const gameId = requireGame(request.params.game_id);
        return jobBody(await database.transaction((tx) => jobIn(tx, gameId, request.params.job_id)));
      },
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
      handler: async (request, reply) => {
        const gameId = requireGame(request.params.game_id);
        await database.transaction((tx) => jobIn(tx, gameId, request.params.job_id));
        const rootId = await engine.retry(request.params.job_id, request.body.node_job_id);
        const view = await database.transaction((tx) => jobIn(tx, gameId, rootId));
        return reply.code(202).header("location", location(gameId, rootId)).send(jobBody(view));
      },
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
      handler: async (request) => {
        const gameId = requireGame(request.params.game_id);
        await database.transaction((tx) => jobIn(tx, gameId, request.params.job_id));
        await engine.cancel(request.params.job_id);
        return jobBody(await database.transaction((tx) => jobIn(tx, gameId, request.params.job_id)));
      },
    }),
    defineRoute({
      method: "PATCH",
      url: `${JOBS}/:job_id`,
      schema: {
        operationId: "patchJob",
        tags: [TAG],
        summary: "标记 / 取消「已处理」（JSON Merge Patch；只对失败的根有意义）",
        params: jobParams,
        headers: clientHeaders,
        body: { content: { [MERGE_PATCH]: { schema: JobPatch } } },
        response: { 200: Job, ...problemResponses(404, 409) },
      },
      handler: async (request) => {
        const gameId = requireGame(request.params.game_id);
        const { handled } = request.body as z.output<typeof JobPatch>;
        await database.transaction((tx) => jobIn(tx, gameId, request.params.job_id));
        await engine.setHandled(request.params.job_id, handled);
        return jobBody(await database.transaction((tx) => jobIn(tx, gameId, request.params.job_id)));
      },
    }),
    defineRoute({
      method: "POST",
      url: collectionMethodPath(JOBS, "batch-retry"),
      schema: {
        operationId: "batchRetryJobs",
        tags: [TAG],
        summary: "批量重试（一个事务，每项一个保存点，逐项结果）",
        params: gameParams,
        headers: clientHeaders,
        body: JobBatch,
        response: {
          207: { description: "逐项结果", content: { "application/json": { schema: BatchResult } } },
          ...problemResponses(404),
        },
      },
      handler: async (request, reply) => {
        const gameId = requireGame(request.params.game_id);
        const ids = request.body.job_ids;
        checkBatchLimit(ids.length, BATCH_LIMIT);
        const results = await database.transaction(async (tx) => {
          // The retried root is J5's Location; a batch result carries no output (ADR-0040 J8).
          const outcomes = (await engine.retryEach(tx, ids, gameId)).map((o) =>
            o.ok ? { ok: true as const, value: undefined } : o,
          );
          return batchResults(ids, outcomes, { errors, requestId: requireContext().request_id, status: 202 });
        });
        return reply.code(207).send({ results });
      },
    }),
    defineRoute({
      method: "POST",
      url: collectionMethodPath(JOBS, "batch-cancel"),
      schema: {
        operationId: "batchCancelJobs",
        tags: [TAG],
        summary: "批量取消（一个事务，每项一个保存点；提交后再取消工作流）",
        params: gameParams,
        headers: clientHeaders,
        body: JobBatch,
        response: {
          207: { description: "逐项结果", content: { "application/json": { schema: BatchResult } } },
          ...problemResponses(404),
        },
      },
      handler: async (request, reply) => {
        const gameId = requireGame(request.params.game_id);
        const ids = request.body.job_ids;
        checkBatchLimit(ids.length, BATCH_LIMIT);
        const { results, workflows } = await database.transaction(async (tx) => {
          const { outcomes, workflows } = await engine.cancelEach(tx, ids, gameId);
          const mapped = batchResults(ids, outcomes, {
            errors,
            requestId: requireContext().request_id,
            status: 200,
          });
          return { results: mapped, workflows };
        });
        // After the commit, only for the items that held (ADR-0015 §6); a failure is left to reconciliation.
        await engine.cancelWorkflows(workflows);
        return reply.code(207).send({ results });
      },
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
      handler: async (request) => {
        const gameId = requireGame(request.params.game_id);
        const { page, page_size } = request.query;
        const attempts = await database.transaction(async (tx) => {
          await jobIn(tx, gameId, request.params.job_id);
          return engine.readAttempts(tx, request.params.job_id);
        });
        const shown = attempts.slice((page - 1) * page_size, page * page_size);
        const items = await Promise.all(shown.map(async (a) => attemptBody(a, await engine.attemptSteps(a))));
        return { items, total: attempts.length, page, page_size };
      },
    }),
    defineRoute({
      method: "GET",
      url: `${JOBS}/:job_id/files/:name`,
      schema: {
        operationId: "getJobFile",
        tags: [TAG],
        summary: "下载 Job 产出的临时文件（每次重新授权，过期返回 410）",
        params: fileParams,
        response: {
          200: {
            description: "文件字节（Content-Disposition 用 RFC 5987 filename*）",
            content: { "*/*": { schema: Binary } },
          },
          ...problemResponses(404, 409, 410, 422),
        },
      },
      handler: async (request, reply) => {
        const gameId = requireGame(request.params.game_id);
        const { job_id: jobId, name } = request.params;
        const file = await database.transaction(async (tx) => {
          await jobIn(tx, gameId, jobId);
          return engine.openFile(tx, jobId, name);
        });
        return (
          reply
            .type(file.media_type)
            .header("content-length", file.size_bytes)
            .header("content-disposition", attachmentDisposition(file.name))
            // The schema shows the bytes as an OpenAPI binary string; Fastify streams the object's body.
            .send(file.body as unknown as string)
        );
      },
    }),
  ];
}
