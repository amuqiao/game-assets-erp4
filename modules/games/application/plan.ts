// The change plan of one game (ADR-0043 §1–§4, §6): the declarations in the code against the registered, effective ones.
// New products are registered, lossless differences adopted; renames, deletions and impactful differences become
// entries that wait for confirmation and freeze their product. Pure.
import type { Decl } from "../contract/schemas.ts";
import { digestOf } from "../domain/digest.ts";
import { type Change, diffDeclarations, isLossless } from "./diff.ts";

export interface DeclaredProduct {
  readonly id: string;
  readonly position: number;
  /** The code's declaration in the G2 representation. */
  readonly view: Decl;
  readonly formerly: readonly string[];
  /** Per attribute (by its current name) the former names it claims. */
  readonly attribute_formerly: Readonly<Record<string, readonly string[]>>;
}

export interface RegisteredProduct {
  readonly id: string;
  readonly position: number;
  readonly effective: Decl;
  /** Set on the frozen target of a pending rename: the old product it takes over. */
  readonly renamed_from: string | null;
}

export type PlanKind = "IMPACT" | "RENAME" | "DELETE";

export interface PlanEntry {
  /** The registered product (the old id of a rename). */
  readonly product_id: string;
  readonly kind: PlanKind;
  readonly renamed_to: string | null;
  readonly attribute_renames: readonly { readonly from: string; readonly to: string }[];
  /** Asked for by the user: the code's functions changed (validation, measuring, ranking), nothing else did. */
  readonly recheck: boolean;
  readonly changes: readonly Change[];
  /** Digest of what the user decides on (not of the item counts, which move while the plan stands). */
  readonly digest: string;
}

export interface GamePlan {
  /** Not registered and not a rename: registered unfrozen. */
  readonly register: readonly DeclaredProduct[];
  /** The target of a rename: registered frozen, carrying the old product's effective declaration. */
  readonly registerRenamed: readonly { readonly from: string; readonly to: DeclaredProduct }[];
  /** Differences all lossless: the code's declaration becomes the effective one now. */
  readonly adopt: readonly { readonly product: DeclaredProduct; readonly changes: readonly Change[] }[];
  /** Declared and registered with no difference: only the position may move. */
  readonly keep: readonly DeclaredProduct[];
  readonly entries: readonly PlanEntry[];
}

const entryDigest = (e: Omit<PlanEntry, "digest">) => digestOf(e);

/** `effective` with attributes renamed as the code's `formerly` claims say, and the renames found. */
function mapAttributes(
  effective: Decl,
  declared: DeclaredProduct,
): { mapped: Decl; renames: { from: string; to: string }[] } {
  const present = new Set(effective.attributes.map((a) => a.name));
  const stillDeclared = new Set(declared.view.attributes.map((a) => a.name));
  const renames: { from: string; to: string }[] = [];
  for (const [to, olds] of Object.entries(declared.attribute_formerly)) {
    if (present.has(to)) continue;
    const found = olds.filter((old) => present.has(old) && !stillDeclared.has(old));
    if (found.length > 1)
      throw new Error(
        `Attribute ${to} of ${declared.id} claims ${found.join(", ")}, all registered: a rename names one`,
      );
    if (found[0] !== undefined) renames.push({ from: found[0], to });
  }
  if (renames.length === 0) return { mapped: effective, renames };
  const to = new Map(renames.map((r) => [r.from, r.to]));
  const name = (n: string) => to.get(n) ?? n;
  const mapped: Decl = {
    ...effective,
    attributes: effective.attributes.map((a) => ({ ...a, name: name(a.name) })),
    title_attribute: name(effective.title_attribute),
    // The stored declaration may predate these display fields (the key is then absent).
    description_attribute: effective.description_attribute == null ? null : name(effective.description_attribute),
    summary_attributes: effective.summary_attributes?.map(name) ?? null,
    // A grade condition on the product's own attribute (a bare name; a dotted path reads another product's) follows it.
    default_grades:
      effective.default_grades?.map((grade) => ({
        ...grade,
        groups: grade.groups.map((group) =>
          group.map((c) => (c.attribute.includes(".") ? c : { ...c, attribute: name(c.attribute) })),
        ),
      })) ?? null,
    media: {
      ...effective.media,
      frames: effective.media.frames
        ? {
            count: name(effective.media.frames.count),
            labels: effective.media.frames.labels === null ? null : name(effective.media.frames.labels),
            layers: effective.media.frames.layers === null ? null : name(effective.media.frames.layers),
            anchors: effective.media.frames.anchors === null ? null : name(effective.media.frames.anchors),
          }
        : null,
      waveform: effective.media.waveform === null ? null : name(effective.media.waveform),
      loop: effective.media.loop == null ? null : name(effective.media.loop),
      nine_slice:
        effective.media.nine_slice == null
          ? null
          : {
              top: name(effective.media.nine_slice.top),
              right: name(effective.media.nine_slice.right),
              bottom: name(effective.media.nine_slice.bottom),
              left: name(effective.media.nine_slice.left),
            },
    },
    slot_attribute: effective.slot_attribute == null ? null : name(effective.slot_attribute),
  };
  return { mapped, renames };
}

function makeEntry(
  product_id: string,
  kind: PlanKind,
  renamed_to: string | null,
  attribute_renames: readonly { from: string; to: string }[],
  recheck: boolean,
  changes: readonly Change[],
): PlanEntry {
  const body = { product_id, kind, renamed_to, attribute_renames, recheck, changes };
  return { ...body, digest: entryDigest(body) };
}

const renameChanges = (renames: readonly { from: string; to: string }[]): Change[] =>
  renames.map((r) => ({ category: "RENAME", path: `attributes.${r.from}`, before: r.from, after: r.to }));

export function planGame(input: {
  readonly declared: readonly DeclaredProduct[];
  readonly registered: readonly RegisteredProduct[];
  /** Registered ids the user asked to recheck against the new code. */
  readonly rechecks: ReadonlySet<string>;
}): GamePlan {
  const registered = new Map(input.registered.map((r) => [r.id, r]));
  const declaredIds = new Set(input.declared.map((d) => d.id));
  const left = input.registered.filter((r) => !declaredIds.has(r.id));
  const claimedBy = new Map<string, string>();
  const register: DeclaredProduct[] = [];
  const registerRenamed: { from: string; to: DeclaredProduct }[] = [];
  const adopt: { product: DeclaredProduct; changes: readonly Change[] }[] = [];
  const keep: DeclaredProduct[] = [];
  const entries: PlanEntry[] = [];

  for (const product of input.declared) {
    const claimed = left.filter((r) => product.formerly.includes(r.id));
    if (claimed.length > 1)
      throw new Error(
        `Product ${product.id} claims ${claimed.map((r) => r.id).join(", ")}, all registered: a rename names one`,
      );
    const old = claimed[0];
    const own = registered.get(product.id);
    if (old !== undefined) {
      if (own !== undefined && own.renamed_from !== old.id)
        throw new Error(`Product ${product.id} is registered and also claims ${old.id}`);
      const taken = claimedBy.get(old.id);
      if (taken !== undefined) throw new Error(`Registered product ${old.id} is claimed by ${taken} and ${product.id}`);
      claimedBy.set(old.id, product.id);
      if (own === undefined) registerRenamed.push({ from: old.id, to: product });
      const { mapped, renames } = mapAttributes(old.effective, product);
      const changes: Change[] = [
        { category: "RENAME", path: "id", before: old.id, after: product.id },
        ...renameChanges(renames),
        ...diffDeclarations({ ...mapped, id: product.id }, product.view),
      ];
      entries.push(makeEntry(old.id, "RENAME", product.id, renames, false, changes));
      continue;
    }
    if (own === undefined) {
      register.push(product);
      continue;
    }
    const { mapped, renames } = mapAttributes(own.effective, product);
    const diffs = diffDeclarations(mapped, product.view);
    const recheck = input.rechecks.has(product.id);
    if (renames.length > 0) {
      entries.push(makeEntry(product.id, "RENAME", null, renames, recheck, [...renameChanges(renames), ...diffs]));
    } else if (!isLossless(diffs) || recheck) {
      const changes =
        diffs.length === 0 ? [{ category: "IMPACT" as const, path: "functions", before: null, after: null }] : diffs;
      entries.push(makeEntry(product.id, "IMPACT", null, [], recheck, changes));
    } else if (diffs.length > 0) adopt.push({ product, changes: diffs });
    else keep.push(product);
  }

  for (const r of left)
    if (!claimedBy.has(r.id))
      entries.push(
        makeEntry(r.id, "DELETE", null, [], false, [{ category: "DELETE", path: "id", before: r.id, after: null }]),
      );
  return { register, registerRenamed, adopt, keep, entries };
}

/** The ids frozen by a plan: each entry's product and the target of a rename. */
export function frozenIds(entries: readonly PlanEntry[]): ReadonlySet<string> {
  return new Set(entries.flatMap((e) => (e.renamed_to === null ? [e.product_id] : [e.product_id, e.renamed_to])));
}
