// The registry resources (ADR-0040 §2.1) as zod schemas: the response schemas of G1–G3 and, inferred from them, the
// view types the projection builds. Each enum is a named component defined once.
import { JobExecutionSchema, JobKindSchema, JobVisibilitySchema } from "@erp4/jobs";
import { ObjectKindSchema, OriginSchema } from "@erp4/platform";
import { z } from "zod";
import type { AttributeDeclaration, Product } from "../contract/schemas.ts";

export {
  AppearanceColor,
  AppearanceIcon,
  AttributeDeclaration,
  AttributeItemType,
  AttributeSource,
  AttributeType,
  Product,
} from "../contract/schemas.ts";

export const Origin = OriginSchema;
export const JobVisibility = JobVisibilitySchema;
export const JobKind = JobKindSchema;
export const JobExecution = JobExecutionSchema;
export const ObjectKind = ObjectKindSchema;

/** A JSON Schema 2020-12 document; item, grade and evidence references carry `x-ref { kind, product? }`. */
export const JsonSchema = z
  .record(z.string(), z.unknown())
  .meta({ id: "JsonSchema", description: "JSON Schema 2020-12；件、档位、证据引用带 x-ref { kind, product? }" });

export const Game = z
  .strictObject({ id: z.string(), title: z.string(), error_prefix: z.string() })
  .meta({ id: "Game" });

export const Preference = z
  .strictObject({ id: z.string(), title: z.string(), description: z.string() })
  .meta({ id: "Preference" });

export const JobType = z
  .strictObject({
    type: z.string(),
    title: z.string(),
    description: z.string(),
    origin: Origin,
    visibility: JobVisibility,
    kind: JobKind,
    execution: JobExecution,
    product_id: z.string().nullable(),
    inputs: z.array(z.strictObject({ role: z.string(), product_id: z.string() })),
    params_schema: JsonSchema,
    result_schema: JsonSchema,
    error_codes: z.array(z.string()),
    retry: z.strictObject({ max: z.int32(), backoff_ms: z.int(), on: z.array(z.string()) }).nullable(),
    timeout_ms: z.int().nullable(),
    queue: z.string(),
    child_types: z.array(z.string()),
    preferences: z.strictObject({ allowed: z.array(Preference), default: z.string() }).nullable(),
    max_items: z.int32().nullable(),
    paid: z.boolean(),
    target_kind: ObjectKind.nullable(),
    /** Titles of the steps the attempt timeline shows by key (J11 `steps[].name`, ADR-0027). */
    steps: z.array(z.strictObject({ key: z.string(), title: z.string() })),
  })
  .meta({ id: "JobType" });

/** A quick-start preset (ADR-0025 §4): parameters for `job_type`, the keys in `fill` left to the user. */
export const Preset = z
  .strictObject({
    key: z.string(),
    title: z.string(),
    description: z.string(),
    job_type: z.string(),
    params: z.record(z.string(), z.unknown()),
    fill: z.array(z.string()),
  })
  .meta({ id: "Preset" });

/** A registered error code (ADR-0008 §2): platform, module and this game's own; `status` null for Job-only codes. */
export const ErrorCode = z
  .strictObject({
    code: z.string(),
    status: z.int32().nullable(),
    title: z.string(),
    hint: z.string().nullable(),
    retryable: z.boolean(),
    origin: Origin,
  })
  .meta({ id: "ErrorCode" });

export type GameView = z.output<typeof Game>;
export type AttributeView = z.output<typeof AttributeDeclaration>;
export type ProductView = z.output<typeof Product>;
export type JobTypeView = z.output<typeof JobType>;
export type JsonSchemaValue = z.output<typeof JsonSchema>;
export type PresetView = z.output<typeof Preset>;
export type ErrorCodeView = z.output<typeof ErrorCode>;
