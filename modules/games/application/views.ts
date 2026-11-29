// The registry resources (ADR-0040 §2.1) as zod schemas: the response schemas of G1–G3 and, inferred from them, the
// view types the projection builds. Each enum is a named component defined once.
import { JobExecutionSchema, JobKindSchema, JobVisibilitySchema } from "@erp4/jobs";
import { ObjectKindSchema, ORIGINS } from "@erp4/platform";
import {
  APPEARANCE_COLORS,
  APPEARANCE_ICONS,
  ATTRIBUTE_ITEM_TYPES,
  ATTRIBUTE_SOURCES,
  ATTRIBUTE_TYPES,
} from "@erp4/sdk";
import { z } from "zod";

export const AttributeType = z.enum(ATTRIBUTE_TYPES).meta({ id: "AttributeType" });
export const AttributeItemType = z.enum(ATTRIBUTE_ITEM_TYPES).meta({ id: "AttributeItemType" });
export const AttributeSource = z.enum(ATTRIBUTE_SOURCES).meta({ id: "AttributeSource" });
export const AppearanceIcon = z.enum(APPEARANCE_ICONS).meta({ id: "AppearanceIcon" });
export const AppearanceColor = z.enum(APPEARANCE_COLORS).meta({ id: "AppearanceColor" });
export const Origin = z.enum(ORIGINS).meta({ id: "Origin" });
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

export const AttributeDeclaration = z
  .strictObject({
    name: z.string(),
    title: z.string(),
    type: AttributeType,
    item_type: AttributeItemType.nullable(),
    constraints: z.strictObject({
      min: z.number().optional(),
      max: z.number().optional(),
      min_length: z.int32().optional(),
      max_length: z.int32().optional(),
      min_items: z.int32().optional(),
      max_items: z.int32().optional(),
    }),
    enum_values: z.array(z.strictObject({ value: z.string(), title: z.string() })).nullable(),
    required: z.boolean(),
    source: AttributeSource,
    unit: z.string().nullable(),
    description: z.string().nullable(),
    key: z.boolean(),
  })
  .meta({ id: "AttributeDeclaration" });

export const Product = z
  .strictObject({
    id: z.string(),
    title: z.string(),
    description: z.string().nullable(),
    attributes: z.array(AttributeDeclaration),
    title_attribute: z.string(),
    media: z.strictObject({ content: z.array(z.string()), report: z.array(z.string()).nullable() }),
    sources: z.array(
      z.strictObject({
        role: z.string(),
        title: z.string(),
        product_id: z.string(),
        required: z.boolean(),
        many: z.strictObject({ min: z.int32(), max: z.int32() }).nullable(),
      }),
    ),
    appearance: z.strictObject({ icon: AppearanceIcon.nullable(), color: AppearanceColor.nullable() }).nullable(),
    deactivated_at: z.iso.datetime().nullable(),
  })
  .meta({ id: "Product" });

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
