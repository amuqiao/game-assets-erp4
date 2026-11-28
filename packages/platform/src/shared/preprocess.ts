// Text → typed value conversions for query strings and environment variables. They use z.preprocess, never z.coerce or
// z.stringbool: the contract keeps the real type (integer, boolean, array) instead of `string` (ADR-0004 M1 结论), and a
// value that does not convert is passed through unchanged so zod reports the type problem on it.
import { z } from "zod";

const INTEGER_TEXT = /^-?(0|[1-9][0-9]*)$/;

/** "42" → 42; anything else is left for the schema to reject. */
export function integerFromText(value: unknown): unknown {
  return typeof value === "string" && INTEGER_TEXT.test(value) ? Number(value) : value;
}

/** "true" / "false" → boolean; anything else is left for the schema to reject. */
export function booleanFromText(value: unknown): unknown {
  if (value === "true") return true;
  if (value === "false") return false;
  return value;
}

/** A single repeated-parameter value → a one-element array (`?state=A` arrives as a string, `?state=A&state=B` as an array). */
export function arrayFromText(value: unknown): unknown {
  return typeof value === "string" ? [value] : value;
}

/** An integer written as text (query parameter, environment variable). */
export function textInteger<T extends z.ZodType<number>>(schema: T) {
  return z.preprocess(integerFromText, schema);
}

/** A boolean written as `true` / `false`. */
export function textBoolean() {
  return z.preprocess(booleanFromText, z.boolean());
}
