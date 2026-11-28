// Shared types defined once (ADR-0040 §1.3, §1.5): the zod schemas the OpenAPI document and the runtime both use.
import { z } from "zod";
import { CELL_CONFLICT_REASONS, FIELD_ERROR_CODES, OBJECT_KINDS } from "./enums.ts";

export const ObjectRef = z.strictObject({ kind: z.enum(OBJECT_KINDS), id: z.string(), name: z.string() });
export type ObjectRef = z.infer<typeof ObjectRef>;

/** One field-level problem; `pointer` is a JSON Pointer (RFC 6901) into the request body (ADR-0008 §1). */
export const FieldError = z.strictObject({
  pointer: z.string(),
  code: z.enum(FIELD_ERROR_CODES),
  message: z.string(),
});
export type FieldError = z.infer<typeof FieldError>;

export const ActionState = z.strictObject({
  allowed: z.boolean(),
  reason_code: z.string().optional(),
  reason: z.string().optional(),
});
export type ActionState = z.infer<typeof ActionState>;

export const CellConflict = z.strictObject({
  cell_id: z.string(),
  reason_code: z.enum(CELL_CONFLICT_REASONS),
  expected_item_id: z.string().nullable(),
  actual_item_id: z.string().nullable(),
});
export type CellConflict = z.infer<typeof CellConflict>;

export const ExportProblem = z.strictObject({
  slot_index: z.int32().optional(),
  cell_id: z.string().optional(),
  code: z.string(),
  message: z.string(),
});
export type ExportProblem = z.infer<typeof ExportProblem>;
