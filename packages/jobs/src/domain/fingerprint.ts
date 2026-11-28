// The code fingerprint frozen at acceptance (ADR-0014 §3–§4): the parameter schema hash plus the type's code version.
// A different fingerprint when an attempt starts fails it with JOB_BASIS_CHANGED; manual retry is refused.
import { z } from "zod";
import type { AnyJobType } from "../contract/define.ts";
import { canonicalJson, sha256Of } from "./canonical.ts";

export function fingerprintOf(type: AnyJobType): string {
  const schema = z.toJSONSchema(type.params, { io: "input", unrepresentable: "any" });
  return sha256Of(canonicalJson({ type: type.type, params: schema, code: type.codeVersion ?? null }));
}
