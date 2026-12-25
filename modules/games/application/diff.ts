// Classifying the difference between a product's effective declaration and the one in the code (ADR-0043 §3). Each
// recognised field has a rule; a changed field no rule knows is always IMPACT (a miss would let a lossy change take
// effect on its own). Pure: both sides are the G2 representation (`Product`).
import { DEFAULT_CONTENT_MAX_BYTES } from "@erp4/sdk";
import type { z } from "zod";
import type { AttributeDeclaration, Decl, PublicDecl } from "../contract/schemas.ts";
import { canonicalJson } from "../domain/digest.ts";

type Attr = z.output<typeof AttributeDeclaration>;
type Source = Decl["sources"][number];

/** A declaration as G2 publishes it: the platform-only fields left out. */
export function publicDecl(decl: Decl): PublicDecl {
  const { default_grades: _grades, sources, ...rest } = decl;
  return { ...rest, sources: sources.map(({ propagate: _p, reference: _r, ...source }) => source) };
}

/** LOSSLESS takes effect on its own; the others wait for confirmation. RENAME is added by the plan, not by `diff`. */
export type ChangeCategory = "LOSSLESS" | "IMPACT" | "RENAME" | "DELETE";

export interface Change {
  readonly category: ChangeCategory;
  /** Dotted path in the declaration, `attributes.<name>.<field>`, `sources.<role>.<field>`, `media.<field>`, … */
  readonly path: string;
  readonly before: unknown;
  readonly after: unknown;
}

const same = (a: unknown, b: unknown) => canonicalJson(a ?? null) === canonicalJson(b ?? null);

type Emit = (category: "LOSSLESS" | "IMPACT", path: string, before: unknown, after: unknown) => void;

/** Fields that never touch an item: a new value is always LOSSLESS. */
function lossless(emit: Emit, path: string, before: unknown, after: unknown): void {
  if (!same(before, after)) emit("LOSSLESS", path, before, after);
}

/** A field every item already satisfies only while it stays the same. */
function strict(emit: Emit, path: string, before: unknown, after: unknown): void {
  if (!same(before, after)) emit("IMPACT", path, before, after);
}

/** A list of allowed values: adding is LOSSLESS, removing any is IMPACT; order alone is LOSSLESS. */
function allowedSet(emit: Emit, path: string, before: readonly string[], after: readonly string[]): void {
  if (same(before, after)) return;
  const kept = new Set(after);
  emit(before.every((v) => kept.has(v)) ? "LOSSLESS" : "IMPACT", path, before, after);
}

/** Lower bounds loosen by getting lower (or absent), upper bounds by getting higher (or absent). */
function bound(emit: Emit, path: string, before: number | undefined, after: number | undefined, lower: boolean): void {
  if (before === after) return;
  const loosened = after === undefined || (before !== undefined && (lower ? after < before : after > before));
  emit(loosened ? "LOSSLESS" : "IMPACT", path, before ?? null, after ?? null);
}

const CONSTRAINT_BOUNDS: readonly (readonly [keyof Attr["constraints"], boolean])[] = [
  ["min", true],
  ["max", false],
  ["min_length", true],
  ["max_length", false],
  ["min_items", true],
  ["max_items", false],
];

/** Members neither side's rules know: a change there is IMPACT. */
function unknownMembers(emit: Emit, at: string, known: readonly string[], before: object, after: object): void {
  const b = before as Record<string, unknown>;
  const a = after as Record<string, unknown>;
  for (const key of Object.keys({ ...b, ...a })) if (!known.includes(key)) strict(emit, `${at}.${key}`, b[key], a[key]);
}

function diffAttribute(emit: Emit, before: Attr, after: Attr): void {
  const at = `attributes.${after.name}`;
  unknownMembers(
    emit,
    at,
    [
      "name",
      "title",
      "description",
      "key",
      "type",
      "item_type",
      "source",
      "unit",
      "required",
      "constraints",
      "enum_values",
    ],
    before,
    after,
  );
  for (const field of ["title", "description", "key"] as const)
    lossless(emit, `${at}.${field}`, before[field], after[field]);
  for (const field of ["type", "item_type", "source", "unit"] as const)
    strict(emit, `${at}.${field}`, before[field], after[field]);
  // optional -> required tightens; required -> optional loosens.
  if (before.required !== after.required)
    emit(after.required ? "IMPACT" : "LOSSLESS", `${at}.required`, before.required, after.required);
  for (const [key, lower] of CONSTRAINT_BOUNDS)
    bound(emit, `${at}.constraints.${key}`, before.constraints[key], after.constraints[key], lower);
  const handled = new Set<string>(CONSTRAINT_BOUNDS.map(([key]) => key));
  for (const key of Object.keys({ ...before.constraints, ...after.constraints }))
    if (!handled.has(key))
      strict(
        emit,
        `${at}.constraints.${key}`,
        (before.constraints as Record<string, unknown>)[key],
        (after.constraints as Record<string, unknown>)[key],
      );
  const valuesOf = (attribute: Attr) => attribute.enum_values?.map((e) => e.value);
  if (valuesOf(before) === undefined || valuesOf(after) === undefined)
    strict(emit, `${at}.enum_values`, before.enum_values, after.enum_values);
  else {
    allowedSet(emit, `${at}.enum_values`, valuesOf(before) as string[], valuesOf(after) as string[]);
    const titles = (attribute: Attr) => attribute.enum_values?.map((e) => [e.value, e.title]);
    const kept = new Set(valuesOf(after));
    const beforeTitles = (titles(before) ?? []).filter(([value]) => kept.has(value as string)).sort();
    const afterTitles = (titles(after) ?? []).filter(([value]) => valuesOf(before)?.includes(value as string)).sort();
    lossless(emit, `${at}.enum_values.title`, beforeTitles, afterTitles);
  }
}

function diffAttributes(emit: Emit, before: Decl["attributes"], after: Decl["attributes"]): void {
  const old = new Map(before.map((a) => [a.name, a]));
  const next = new Map(after.map((a) => [a.name, a]));
  for (const attribute of before)
    if (!next.has(attribute.name)) emit("IMPACT", `attributes.${attribute.name}`, attribute, null);
  for (const attribute of after) {
    const was = old.get(attribute.name);
    if (was === undefined)
      emit(attribute.required ? "IMPACT" : "LOSSLESS", `attributes.${attribute.name}`, null, attribute);
    else diffAttribute(emit, was, attribute);
  }
  const common = (list: Decl["attributes"], other: Map<string, Attr>) =>
    list.map((a) => a.name).filter((n) => other.has(n));
  if (!same(common(before, next), common(after, old)))
    emit("LOSSLESS", "attributes.order", common(before, next), common(after, old));
}

function diffSource(emit: Emit, before: Source, after: Source): void {
  const at = `sources.${after.role}`;
  unknownMembers(
    emit,
    at,
    ["role", "title", "product_id", "required", "many", "required_on_restore", "propagate", "reference"],
    before,
    after,
  );
  lossless(emit, `${at}.title`, before.title, after.title);
  // Only how later Jobs consume the source: no item is touched.
  lossless(emit, `${at}.propagate`, before.propagate, after.propagate);
  lossless(emit, `${at}.reference`, before.reference, after.reference);
  strict(emit, `${at}.product_id`, before.product_id, after.product_id);
  strict(emit, `${at}.required_on_restore`, before.required_on_restore, after.required_on_restore);
  if (before.required !== after.required)
    emit(after.required ? "IMPACT" : "LOSSLESS", `${at}.required`, before.required, after.required);
  if (same(before.many, after.many)) return;
  // A single role stores one item; a many-role takes min..max. Wider (or the same one-item case inside) loosens.
  const range = (many: Source["many"]) => (many === null ? { min: 1, max: 1 } : many);
  const [old, next] = [range(before.many), range(after.many)];
  const loosened = before.many !== null && after.many !== null && next.min <= old.min && next.max >= old.max;
  emit(loosened ? "LOSSLESS" : "IMPACT", `${at}.many`, before.many, after.many);
}

function diffSources(emit: Emit, before: Decl["sources"], after: Decl["sources"]): void {
  const old = new Map(before.map((s) => [s.role, s]));
  const next = new Map(after.map((s) => [s.role, s]));
  for (const source of before) if (!next.has(source.role)) emit("IMPACT", `sources.${source.role}`, source, null);
  for (const source of after) {
    const was = old.get(source.role);
    if (was === undefined) emit(source.required ? "IMPACT" : "LOSSLESS", `sources.${source.role}`, null, source);
    else diffSource(emit, was, source);
  }
  const common = (list: Decl["sources"], other: Map<string, Source>) =>
    list.map((s) => s.role).filter((r) => other.has(r));
  if (!same(common(before, next), common(after, old)))
    emit("LOSSLESS", "sources.order", common(before, next), common(after, old));
}

const MEDIA_DISPLAY = ["loop", "nine_slice"] as const;

function diffMedia(emit: Emit, before: Decl["media"], after: Decl["media"]): void {
  allowedSet(emit, "media.content", before.content, after.content);
  allowedSet(emit, "media.report", before.report ?? [], after.report ?? []);
  const limit = (media: Decl["media"]) => media.max_bytes ?? DEFAULT_CONTENT_MAX_BYTES;
  if (!same(before.max_bytes, after.max_bytes))
    emit(limit(after) >= limit(before) ? "LOSSLESS" : "IMPACT", "media.max_bytes", before.max_bytes, after.max_bytes);
  // Fields: the keys are what the content is read by; their titles are names.
  const keys = (media: Decl["media"]) => media.fields?.map((f) => f.key) ?? null;
  strict(emit, "media.fields.keys", keys(before), keys(after));
  lossless(
    emit,
    "media.fields.titles",
    before.fields?.map((f) => f.title) ?? null,
    after.fields?.map((f) => f.title) ?? null,
  );
  strict(emit, "media.frames", before.frames, after.frames);
  strict(emit, "media.waveform", before.waveform, after.waveform);
  const handled = new Set(["content", "report", "max_bytes", "fields", "frames", "waveform", ...MEDIA_DISPLAY]);
  const b = before as Record<string, unknown>;
  const a = after as Record<string, unknown>;
  // Display-only declarations (how the workbench draws the content): never touch an item.
  for (const key of MEDIA_DISPLAY) lossless(emit, `media.${key}`, b[key], a[key]);
  for (const key of Object.keys({ ...before, ...after }))
    if (!handled.has(key)) strict(emit, `media.${key}`, b[key], a[key]);
}

// `default_grades`: ladders are judged again at start-up (ADR-0043 §3), they never wait in the plan.
const PRODUCT_LOSSLESS = [
  "title",
  "description",
  "importable",
  // 只切换候选资格，不改原件。未采用的旧件也要审核。
  "review_required",
  "review_tags",
  "appearance",
  "summary_attributes",
  "default_grades",
  // How an album's slots are filled and checked (ADR-0042 §9–§10): no item is touched.
  "slot_attribute",
  "slot_spec",
] as const;
const PRODUCT_HANDLED = new Set<string>([
  "id",
  ...PRODUCT_LOSSLESS,
  "title_attribute",
  "description_attribute",
  "attributes",
  "media",
  "sources",
]);

/** The changes from `effective` to `code`, in a stable order. Product ids are the same on both sides. */
export function diffDeclarations(effective: Decl, code: Decl): readonly Change[] {
  const changes: Change[] = [];
  // An absent member (a field one side does not declare) is written as null: changes are JSON (G12, change records).
  const emit: Emit = (category, path, before, after) =>
    changes.push({ category, path, before: before ?? null, after: after ?? null });
  for (const field of PRODUCT_LOSSLESS) lossless(emit, field, effective[field], code[field]);
  strict(emit, "title_attribute", effective.title_attribute, code.title_attribute);
  diffAttributes(emit, effective.attributes, code.attributes);
  diffMedia(emit, effective.media, code.media);
  diffSources(emit, effective.sources, code.sources);
  const e = effective as Record<string, unknown>;
  const c = code as Record<string, unknown>;
  lossless(emit, "description_attribute", e.description_attribute, c.description_attribute);
  for (const key of Object.keys({ ...e, ...c })) if (!PRODUCT_HANDLED.has(key)) strict(emit, key, e[key], c[key]);
  return changes;
}

/** Whether every change takes effect without asking. */
export const isLossless = (changes: readonly Change[]) => changes.every((c) => c.category === "LOSSLESS");
