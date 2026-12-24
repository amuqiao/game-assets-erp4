// The Job resource and its parts as the platform's Job interface shows them (ADR-0040 §2.2): the engine's copy, its
// neutral inputs and outputs (`first` is a neutral reference: titles and thumbnails come from the owning module's
// queries, ADR-0012 §2), cost, failure and `actions`. No business words.
import { ActionState, ExportProblem, ObjectKindSchema, RequestSourceSchema } from "@erp4/platform";
import { z } from "zod";
import { CostStatusSchema, JobStateSchema, RefKindSchema, StepStateSchema } from "../contract/schemas.ts";

/** Money in integer micro units per ISO 4217 currency; null where nothing was spent. */
export const Cost = z
  .strictObject({
    status: CostStatusSchema,
    micros: z.record(z.string().regex(/^[A-Z]{3}$/), z.int()),
  })
  .meta({ id: "Cost" });

/** Why a Job failed (`problems` only for ALBUM_EXPORT_REJECTED, ADR-0040 §1.5). */
export const JobFailure = z
  .strictObject({
    code: z.string(),
    title: z.string(),
    hint: z.string().nullable(),
    retryable: z.boolean(),
    detail: z.string().optional(),
    problems: z.array(ExportProblem).optional(),
  })
  .meta({ id: "JobFailure" });

/** A Job in brief (ADR-0040 §1.3 `JobSummary`): a schedule's last run and its run records embed it. */
export const JobSummary = z
  .strictObject({
    id: z.string(),
    type: z.string(),
    state: JobStateSchema,
    created_at: z.iso.datetime(),
    finished_at: z.iso.datetime().nullable(),
    failure: z.strictObject({ code: z.string(), title: z.string() }).nullable(),
  })
  .meta({ id: "JobSummary" });

/**
 * One temporary file of the shell's `result.files[]` (ADR-0014 §6, ADR-0040 §2.2): filled by the engine from the leaf
 * execution's files, never by the type's own result (`result_schema` does not describe it). Downloaded through J12
 * until `expires_at`.
 */
export const JobFileSchema = z
  .strictObject({
    name: z.string(),
    media_type: z.string(),
    size_bytes: z.int().min(0),
    expires_at: z.iso.datetime(),
  })
  .meta({ id: "JobFile" });

/** Bytes of a download. */
export const Binary = z.string().meta({ format: "binary" });

/** Free-form JSON object: frozen parameters and basis. */
const JsonObject = z.record(z.string(), z.unknown());

export const Job = z
  .strictObject({
    id: z.string(),
    type: z.string(),
    state: JobStateSchema,
    source: RequestSourceSchema,
    /** The schedule that submitted it (`source = SCHEDULE`); a neutral reference, its name is read by id. */
    source_ref: z.strictObject({ kind: ObjectKindSchema, id: z.string() }).nullable(),
    parent_job_id: z.string().nullable(),
    root_job_id: z.string(),
    /** Unique within the parent; a batch entry is `entry:<index>`. */
    call_key: z.string().nullable(),
    child_count: z.int32().min(0),
    /** The object an object-action Job acts on. */
    target: z.strictObject({ kind: ObjectKindSchema, id: z.string(), action: z.string() }).nullable(),
    params: JsonObject,
    /** The frozen basis: chosen preference / allocator / provider and model, rule snapshot, code fingerprint. */
    basis: z.looseObject({ output_types: z.array(z.string()).optional() }),
    inputs: z.array(z.strictObject({ role: z.string(), ref_kind: RefKindSchema, ref_id: z.string() })),
    /** From `job_outputs`; `first` is the registrant's first output (lowest `position`). */
    outputs: z.strictObject({
      count: z.int32().min(0),
      first: z.strictObject({ ref_kind: RefKindSchema, ref_id: z.string() }).nullable(),
    }),
    /** Fixed by the type (`JobType.result_schema`); null until it succeeds. */
    result: z.unknown().meta({ description: "按类型固定（见 JobType.result_schema）；成功前为 null" }),
    failure: JobFailure.nullable(),
    attempt: z.int32().min(1),
    progress: z.strictObject({ done: z.int32().min(0), failed: z.int32().min(0), total: z.int32().min(0) }).nullable(),
    cost: Cost.nullable(),
    priority: z.int32(),
    idempotency_key: z.string().nullable(),
    /** Only meaningful on a FAILED root. */
    handled: z.boolean(),
    created_at: z.iso.datetime(),
    started_at: z.iso.datetime().nullable(),
    finished_at: z.iso.datetime().nullable(),
    actions: z.strictObject({ retry: ActionState, cancel: ActionState, set_handled: ActionState, rerun: ActionState }),
  })
  .meta({ id: "Job" });

/** `POST /jobs`: a type, its parameters and a priority (1–9, default 5). */
export const JobSubmission = z
  .strictObject({ type: z.string(), params: JsonObject, priority: z.int32().min(1).max(9).default(5) })
  .meta({ id: "JobSubmission" });

/** `:retry`: optionally a node of the failed chain; the retry lands on the failed root. */
export const JobRetry = z.strictObject({ node_job_id: z.string().optional() }).meta({ id: "JobRetry" });

/** 仅引用真实记录，节点不携带布局、颜色或执行指令。 */
export const JobExecutionTopology = z
  .strictObject({
    nodes: z.array(
      z.union([
        z.strictObject({ id: z.string(), step_index: z.int32().min(0) }),
        z.strictObject({ id: z.string(), call_key: z.string().min(1) }),
      ]),
    ),
    edges: z.array(z.strictObject({ source: z.string(), target: z.string() })),
  })
  .meta({ id: "JobExecutionTopology" });

/** One attempt of a Job with its steps, read from the engine's step records. */
export const JobAttempt = z
  .strictObject({
    attempt: z.int32().min(1),
    state: JobStateSchema,
    started_at: z.iso.datetime().nullable(),
    finished_at: z.iso.datetime().nullable(),
    failure: JobFailure.nullable(),
    cost: Cost.nullable(),
    topology: JobExecutionTopology,
    steps: z.array(
      z.strictObject({
        name: z.string(),
        system_title: z.string().optional(),
        state: StepStateSchema,
        started_at: z.iso.datetime(),
        finished_at: z.iso.datetime().nullable(),
        error: z.strictObject({ code: z.string(), detail: z.string().optional() }).nullable(),
      }),
    ),
  })
  .meta({ id: "JobAttempt" });
