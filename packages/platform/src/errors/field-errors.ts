// zod issues → field-level problems (ADR-0008 §1): one `FieldError` per problem, `pointer` a JSON Pointer (RFC 6901).
import type { z } from "zod";
import { FIELD_ERROR_CODES, type FieldErrorCode } from "../shared/enums.ts";
import type { FieldError } from "../shared/schemas.ts";

type Issue = z.core.$ZodIssue;

/** RFC 6901: `~` → `~0`, `/` → `~1`. The empty path is the whole document (""). */
export function jsonPointer(path: readonly PropertyKey[]): string {
  return path.map((segment) => `/${String(segment).replaceAll("~", "~0").replaceAll("/", "~1")}`).join("");
}

function valueAt(input: unknown, path: readonly PropertyKey[]): unknown {
  let current: unknown = input;
  for (const segment of path) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<PropertyKey, unknown>)[segment];
  }
  return current;
}

function bound(value: number | bigint): string {
  return String(value);
}

function sizeOrigin(origin: string): "length" | "items" | "value" {
  if (origin === "string") return "length";
  if (origin === "array" || origin === "set") return "items";
  return "value";
}

function tooBig(issue: z.core.$ZodIssueTooBig): [FieldErrorCode, string] {
  const max = bound(issue.maximum);
  switch (sizeOrigin(issue.origin)) {
    case "length":
      return ["TOO_LONG", issue.exact ? `长度须为 ${max}` : `长度不能超过 ${max}`];
    case "items":
      return ["TOO_LONG", issue.exact ? `须为 ${max} 项` : `最多 ${max} 项`];
    default:
      return ["OUT_OF_RANGE", issue.inclusive === false ? `须小于 ${max}` : `不能大于 ${max}`];
  }
}

function tooSmall(issue: z.core.$ZodIssueTooSmall): [FieldErrorCode, string] {
  const min = bound(issue.minimum);
  switch (sizeOrigin(issue.origin)) {
    case "length":
      return ["TOO_SHORT", issue.exact ? `长度须为 ${min}` : `长度不能少于 ${min}`];
    case "items":
      return ["TOO_SHORT", issue.exact ? `须为 ${min} 项` : `至少 ${min} 项`];
    default:
      return ["OUT_OF_RANGE", issue.inclusive === false ? `须大于 ${min}` : `不能小于 ${min}`];
  }
}

function isFieldErrorCode(value: unknown): value is FieldErrorCode {
  return typeof value === "string" && (FIELD_ERROR_CODES as readonly string[]).includes(value);
}

/**
 * Maps zod issues to field errors. `input` is the value that was parsed (to tell a missing field from a wrong type);
 * `prefix` is prepended to every pointer (the request part for non-body parameters, see `requestPartPrefix`).
 * A custom issue may name its code with `params: { code: <FieldErrorCode> }`; otherwise it is `NOT_ALLOWED`.
 */
export function fieldErrorsFromZod(
  issues: readonly Issue[],
  input: unknown,
  prefix: readonly PropertyKey[] = [],
): FieldError[] {
  const errors: FieldError[] = [];
  for (const issue of issues) {
    const path = [...prefix, ...issue.path];
    const pointer = jsonPointer(path);
    switch (issue.code) {
      case "invalid_type":
        if (valueAt(input, issue.path) === undefined) errors.push({ pointer, code: "REQUIRED", message: "必填" });
        else errors.push({ pointer, code: "TYPE_MISMATCH", message: `类型不对，应为 ${issue.expected}` });
        break;
      case "too_big": {
        const [code, message] = tooBig(issue);
        errors.push({ pointer, code, message });
        break;
      }
      case "too_small": {
        const [code, message] = tooSmall(issue);
        errors.push({ pointer, code, message });
        break;
      }
      case "invalid_format":
        errors.push({ pointer, code: "PATTERN_MISMATCH", message: `格式不对（${issue.format}）` });
        break;
      case "not_multiple_of":
        errors.push({ pointer, code: "OUT_OF_RANGE", message: `须为 ${issue.divisor} 的倍数` });
        break;
      case "unrecognized_keys":
        for (const key of issue.keys)
          errors.push({ pointer: jsonPointer([...path, key]), code: "UNKNOWN_FIELD", message: "未知字段" });
        break;
      case "invalid_value":
        // A missing enum or literal field is reported as invalid_value by zod: it is missing, not a wrong value.
        if (valueAt(input, issue.path) === undefined) {
          errors.push({ pointer, code: "REQUIRED", message: "必填" });
          break;
        }
        errors.push({
          pointer,
          code: "NOT_ALLOWED",
          message: `取值不在允许范围内：${issue.values.map((v) => String(v)).join(" / ")}`,
        });
        break;
      case "invalid_union":
      case "invalid_key":
      case "invalid_element":
        errors.push({ pointer, code: "TYPE_MISMATCH", message: "类型或形状不对" });
        break;
      case "custom": {
        // A refinement on a value that is not there (a custom schema of a required field) reads as missing.
        if (valueAt(input, issue.path) === undefined) {
          errors.push({ pointer, code: "REQUIRED", message: "必填" });
          break;
        }
        const code = issue.params?.code;
        errors.push({ pointer, code: isFieldErrorCode(code) ? code : "NOT_ALLOWED", message: issue.message });
        break;
      }
    }
  }
  return errors;
}
