// Shared types defined once (ADR-0040 §1.3, §1.5): the zod schemas the OpenAPI document and the runtime both use.
import { z } from "zod";
import { CELL_CONFLICT_REASONS, FIELD_ERROR_CODES, OBJECT_KINDS, ORIGINS, REQUEST_SOURCES, SCOPES } from "./enums.ts";

/** Named enum components owned by the foundation (ADR-0040 §1.6); every schema that needs one reuses these. */
export const ObjectKindSchema = z.enum(OBJECT_KINDS).meta({ id: "ObjectKind" });
export const RequestSourceSchema = z.enum(REQUEST_SOURCES).meta({ id: "RequestSource" });
export const ScopeSchema = z.enum(SCOPES).meta({ id: "Scope" });
/** Who declared a registered thing (G3, G6, G7, G9): shared by the registry lists of games and albums. */
export const OriginSchema = z.enum(ORIGINS).meta({ id: "Origin" });

export const ObjectRef = z
  .strictObject({ kind: ObjectKindSchema, id: z.string(), name: z.string() })
  .meta({ id: "ObjectRef" });
export type ObjectRef = z.infer<typeof ObjectRef>;

/** One field-level problem; `pointer` is a JSON Pointer (RFC 6901) into the request body (ADR-0008 §1). */
export const FieldError = z.strictObject({
  pointer: z.string(),
  code: z.enum(FIELD_ERROR_CODES),
  message: z.string(),
});
export type FieldError = z.infer<typeof FieldError>;

export const ActionState = z
  .strictObject({
    allowed: z.boolean(),
    reason_code: z.string().optional(),
    reason: z.string().optional(),
  })
  .meta({ id: "ActionState" });
export type ActionState = z.infer<typeof ActionState>;

export const CellConflictReasonSchema = z.enum(CELL_CONFLICT_REASONS).meta({ id: "CellConflictReason" });

/** One cell a cell write or a plan application conflicted on (ADR-0040 §1.5 `conflicts[]`). */
export const CellConflict = z
  .strictObject({
    cell_id: z.string(),
    reason_code: CellConflictReasonSchema,
    expected_item_id: z.string().nullable(),
    actual_item_id: z.string().nullable(),
  })
  .meta({ id: "CellConflict" });
export type CellConflict = z.infer<typeof CellConflict>;

/** One problem an exporter found, located to a slot or cell when it can be (ADR-0040 §1.5 `problems[]`). */
export const ExportProblem = z
  .strictObject({
    slot_index: z.int32().optional(),
    cell_id: z.string().optional(),
    code: z.string(),
    message: z.string(),
  })
  .meta({ id: "ExportProblem" });
export type ExportProblem = z.infer<typeof ExportProblem>;
