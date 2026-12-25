// problem+json (RFC 9457, ADR-0008 §1): the title comes from the error registry, extension members only from the
// registered list (ADR-0040 §1.5), every problem carries the request id.
import { z } from "zod";
import { CellConflict, ExportProblem, type FieldError, ObjectRef } from "../shared/schemas.ts";
import type { AppError } from "./app-error.ts";
import { INTERNAL_ERROR } from "./platform-errors.ts";
import type { ErrorRegistry } from "./registry.ts";

export const PROBLEM_CONTENT_TYPE = "application/problem+json";

export interface Problem {
  readonly type: "about:blank";
  readonly title: string;
  readonly status: number;
  readonly detail?: string;
  readonly code: string;
  readonly errors?: readonly FieldError[];
  readonly request_id: string;
  readonly [member: string]: unknown;
}

/**
 * One named extension member: which codes may carry it, the schema of its value and where it appears (ADR-0040 §1.5
 * 「出现在」): on an HTTP problem, or on a Job's `failure` record.
 */
export interface ProblemExtension {
  readonly member: string;
  readonly codes: readonly string[];
  readonly schema: z.ZodType;
  readonly in: "PROBLEM" | "FAILURE";
}

/** The registered extension members (ADR-0040 §1.5); the OpenAPI rule test allows nothing else. */
export const PROBLEM_EXTENSIONS: readonly ProblemExtension[] = [
  {
    member: "holders",
    codes: ["ITEM_HAS_HOLDERS", "PRODUCT_APPLY_BLOCKED"],
    schema: z.array(ObjectRef),
    in: "PROBLEM",
  },
  {
    member: "conflicts",
    codes: ["ALBUM_CELL_CONFLICT", "ALLOCATION_PLAN_STALE"],
    schema: z.array(CellConflict),
    in: "PROBLEM",
  },
  { member: "problems", codes: ["ALBUM_EXPORT_REJECTED"], schema: z.array(ExportProblem), in: "FAILURE" },
  // A publish refusal locates its problems to the slot or cell (ADR-0040 A8, M12).
  {
    member: "problems",
    codes: ["ALBUM_SPEC_UNMET", "ALBUM_SLOTS_STALE", "ALBUM_ITEMS_NOT_APPROVED", "ALBUM_DELIVERY_UNMET"],
    schema: z.array(ExportProblem),
    in: "PROBLEM",
  },
];

/** The members an HTTP problem may carry. */
export const HTTP_PROBLEM_EXTENSIONS = PROBLEM_EXTENSIONS.filter((e) => e.in === "PROBLEM");

/** The members a Job failure record may carry (the engine checks them the same way, ADR-0014 §5). */
export const FAILURE_EXTENSIONS = PROBLEM_EXTENSIONS.filter((e) => e.in === "FAILURE");

const BASE_MEMBERS = new Set(["type", "title", "status", "detail", "code", "errors", "request_id"]);

/** A problem that cannot be built from an error: unknown code, a Job-only code over HTTP, an unregistered member. */
export class ProblemMappingError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ProblemMappingError";
  }
}

/**
 * The extension members `code` carries, each checked against its schema. Throws `ProblemMappingError` for a member that
 * is not registered for the code or whose value does not match: both are programming errors, never client errors.
 */
export function checkedExtensions(
  code: string,
  extensions: Readonly<Record<string, unknown>>,
  registered: readonly ProblemExtension[] = HTTP_PROBLEM_EXTENSIONS,
): Record<string, unknown> {
  const members: Record<string, unknown> = {};
  for (const [member, value] of Object.entries(extensions)) {
    const extension = registered.find((e) => e.member === member && e.codes.includes(code));
    if (BASE_MEMBERS.has(member) || extension === undefined)
      throw new ProblemMappingError(`Extension member "${member}" is not registered for ${code}`);
    const parsed = extension.schema.safeParse(value);
    if (!parsed.success)
      throw new ProblemMappingError(`Extension member "${member}" of ${code} does not match its schema`, {
        cause: parsed.error,
      });
    members[member] = parsed.data;
  }
  return members;
}

/** The problem for a business error; throws `ProblemMappingError` when the error cannot be shown as registered. */
export function problemOf(error: AppError, registry: ErrorRegistry, requestId: string): Problem {
  const definition = registry.get(error.code);
  if (definition === undefined) throw new ProblemMappingError(`Error code ${error.code} is not registered`);
  if (definition.status === null)
    throw new ProblemMappingError(`Error code ${error.code} is a Job failure code and has no HTTP status`);
  return {
    type: "about:blank",
    title: definition.title,
    status: definition.status,
    ...(error.detail === undefined ? {} : { detail: error.detail }),
    code: error.code,
    ...(error.errors === undefined ? {} : { errors: error.errors }),
    request_id: requestId,
    ...checkedExtensions(error.code, error.extensions),
  };
}

/** The problem for a failure the code did not foresee: no internal details leave the process. */
export function internalProblem(requestId: string): Problem {
  return {
    type: "about:blank",
    title: INTERNAL_ERROR.title,
    status: 500,
    code: "INTERNAL_ERROR",
    request_id: requestId,
  };
}
