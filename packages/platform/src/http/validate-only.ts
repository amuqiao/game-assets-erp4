// `validate_only=true` (AIP-163, ADR-0008 §4): the same path runs only the validation half of the operation and answers
// `200 { ok: true, …preview }`; failures are the same problems as the real request.
import { z } from "zod";
import { booleanFromText } from "../shared/preprocess.ts";

/** The `validate_only` query parameter, default false. */
export const validateOnlyParam = z.preprocess(booleanFromText, z.boolean()).default(false);

/** The check result without a preview. */
export const ValidationPassed = z.strictObject({ ok: z.literal(true) });
export type ValidationPassed = z.infer<typeof ValidationPassed>;

/** The check result with a named preview (only `:set-slots` has one: `removed[]`). */
export function validationPassedWith<S extends z.ZodRawShape>(preview: S) {
  return z.strictObject({ ok: z.literal(true), ...preview });
}

export const VALIDATION_PASSED: ValidationPassed = Object.freeze({ ok: true });

/**
 * The response map of an operation that accepts `validate_only`: `200` is the check result, `status` the real result.
 * Operations whose real success is also `200` (`:set-slots`, `:apply-plan`) declare a `oneOf` on `ok` themselves.
 */
export function validateOnlyResponses<C extends z.ZodType, R extends z.ZodType, S extends 201 | 202>(responses: {
  readonly check: C;
  readonly status: S;
  readonly result: R;
}) {
  return { 200: responses.check, [responses.status]: responses.result } as { 200: C } & Record<S, R>;
}
