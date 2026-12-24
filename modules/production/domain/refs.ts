// References inside parameters (ADR-0027 §2): a parameter value at a schema position tagged `x-ref` is a reference.
// Walks a JSON Schema (as zod emits it) alongside a parsed value; pure.

export interface FoundRef {
  /** The top-level parameter key the reference sits under (the role it is bound with in `job_inputs`). */
  readonly key: string;
  readonly kind: string;
  readonly product: string | null;
  readonly id: string;
  /** JSON Pointer of the value inside the parameters. */
  readonly pointer: string;
}

type Schema = Record<string, unknown>;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const escapePointer = (segment: string) => segment.replaceAll("~", "~0").replaceAll("/", "~1");

function walk(schema: unknown, value: unknown, path: readonly string[], found: FoundRef[]): void {
  if (!isObject(schema) || value === undefined) return;
  const ref = schema["x-ref"];
  if (isObject(ref) && typeof value === "string" && typeof ref.kind === "string") {
    found.push({
      key: path[0] ?? "",
      kind: ref.kind,
      product: typeof ref.product === "string" ? ref.product : null,
      id: value,
      pointer: `/${path.map(escapePointer).join("/")}`,
    });
    return;
  }
  for (const branch of ["anyOf", "oneOf", "allOf"] as const) {
    const options = schema[branch];
    if (Array.isArray(options)) for (const option of options) walk(option, value, path, found);
  }
  if (Array.isArray(value)) {
    const prefix = Array.isArray(schema.prefixItems) ? schema.prefixItems : [];
    value.forEach((entry, index) => {
      walk(prefix[index] ?? schema.items, entry, [...path, String(index)], found);
    });
    return;
  }
  if (isObject(value) && isObject(schema.properties)) {
    for (const [key, entry] of Object.entries(value))
      walk((schema.properties as Schema)[key] ?? schema.additionalProperties, entry, [...path, key], found);
  }
}

/** Every reference in `value` (parsed parameters) by the `x-ref` tags of `schema`, in document order, once each. */
export function refsIn(schema: Schema, value: unknown): FoundRef[] {
  const found: FoundRef[] = [];
  walk(schema, value, [], found);
  const seen = new Set<string>();
  return found.filter((ref) => {
    if (seen.has(ref.pointer)) return false;
    seen.add(ref.pointer);
    return true;
  });
}

/** 绑定角色取计划条目。仅当原请求同一行同一字段确实引用该原料时，才把错误指向该字段。 */
export function plannedRefs(
  batchSchema: Schema,
  params: unknown,
  entrySchema: Schema,
  plan: readonly unknown[],
): FoundRef[] {
  const preflight = batchSchema["x-preflight"];
  const rows = isObject(preflight) && typeof preflight.rows === "string" ? preflight.rows : undefined;
  const original = new Map(rows ? refsIn(batchSchema, params).map((ref) => [ref.pointer, ref]) : []);
  return plan.flatMap((entry, index) =>
    refsIn(entrySchema, entry).map((ref) => {
      const path = rows ? `/${escapePointer(rows)}/${index}${ref.pointer}` : "";
      const source = original.get(path);
      const matched = source && source.kind === ref.kind && source.product === ref.product && source.id === ref.id;
      return { ...ref, pointer: matched ? path : "" };
    }),
  );
}
