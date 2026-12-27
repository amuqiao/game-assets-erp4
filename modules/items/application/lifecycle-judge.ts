// Judging an item against a product declaration that took (or will take) effect (ADR-0043 §5): the attributes after
// renaming and backfilling, the media types and size, the source roles. Pure; the plan counts with it and the confirmed
// application writes with it, restoring from the trash asks it too.
import { type AttributeCheckSpec, checkAttributes } from "@erp4/sdk";

export interface JudgeTarget {
  readonly attributes: readonly AttributeCheckSpec[];
  readonly media: {
    readonly content: readonly string[];
    readonly report: readonly string[];
    readonly max_bytes: number | null;
  };
  readonly sources: readonly {
    readonly role: string;
    readonly required: boolean;
    readonly many: { readonly min: number; readonly max: number } | null;
  }[];
  /** Attribute renames: old name to new name. */
  readonly renames: readonly { readonly from: string; readonly to: string }[];
  /** 这次确认删掉的属性：丢弃旧值。没有列在这里的未声明属性仍判不合规。 */
  readonly drops: readonly string[];
  /** Values given for new required attributes (checked like any value). */
  readonly backfill: Readonly<Record<string, unknown>>;
}

export interface JudgedRow {
  readonly id: string;
  readonly attributes: Readonly<Record<string, unknown>>;
  readonly media_type: string;
  readonly content_size_bytes: number;
  readonly report_media_type: string | null;
}

/** The attributes under the new names, without the dropped ones, with the backfill for what is missing. */
export function migratedAttributes(
  target: Pick<JudgeTarget, "renames" | "drops" | "backfill">,
  attributes: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const to = new Map(target.renames.map((r) => [r.from, r.to]));
  const result: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(attributes))
    if (to.has(name) || !target.drops.includes(name)) result[to.get(name) ?? name] = value;
  for (const [name, value] of Object.entries(target.backfill)) if (!Object.hasOwn(result, name)) result[name] = value;
  return result;
}

/** Problem codes of `row` under `target`, `[]` when it fits; `attributes` are the migrated ones. */
export function judgeRow(
  target: JudgeTarget,
  row: JudgedRow,
  attributes: Readonly<Record<string, unknown>>,
  sourceCounts: ReadonlyMap<string, number>,
): string[] {
  const codes: string[] = checkAttributes({ attributes: target.attributes }, attributes).issues.map(
    (i) => `${i.code}:${i.path[0] ?? ""}`,
  );
  if (!target.media.content.includes(row.media_type)) codes.push("MEDIA_TYPE_NOT_ALLOWED");
  if (row.report_media_type !== null && !target.media.report.includes(row.report_media_type))
    codes.push("REPORT_TYPE_NOT_ALLOWED");
  if (target.media.max_bytes !== null && row.content_size_bytes > target.media.max_bytes)
    codes.push("CONTENT_TOO_LARGE");
  const roles = new Map(target.sources.map((s) => [s.role, s]));
  for (const role of sourceCounts.keys()) if (!roles.has(role)) codes.push(`SOURCE_ROLE_UNKNOWN:${role}`);
  for (const source of target.sources) {
    const count = sourceCounts.get(source.role) ?? 0;
    // Same rule as creating an item (domain/sources.ts): none is fine unless the role is required; once present, the
    // count must lie within `many` (one at most without `many`).
    if (count === 0) {
      if (source.required) codes.push(`SOURCE_REQUIRED:${source.role}`);
      continue;
    }
    const min = source.many === null ? 1 : source.many.min;
    const max = source.many === null ? 1 : source.many.max;
    if (count < min) codes.push(`SOURCE_REQUIRED:${source.role}`);
    else if (count > max) codes.push(`SOURCE_TOO_MANY:${source.role}`);
  }
  return codes;
}

/** The target a product's declaration in effect makes (no renames, no size limit: the catalog does not know it). */
export function specTarget(product: {
  readonly attributes: readonly AttributeCheckSpec[];
  readonly media: { readonly content: readonly string[]; readonly report: readonly string[] };
  readonly sources: readonly {
    readonly role: string;
    readonly required: boolean;
    readonly many: { readonly min: number; readonly max: number } | null;
  }[];
}): JudgeTarget {
  return {
    attributes: product.attributes,
    media: { content: product.media.content, report: product.media.report, max_bytes: null },
    sources: product.sources,
    renames: [],
    drops: [],
    backfill: {},
  };
}
