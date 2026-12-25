// Attached inputs (ADR-0042 §6): a production or batch whose parameter references a single item of a product with
// `propagate` source roles (a style and its reference images) consumes those sources too. Admission binds them as
// inputs under `<parameter>.<role>` and locks them like any input (none can be deleted while the Job runs), grants
// the digests of the PNG ones to `images.generate` through the basis, and checks the frozen image model can take that many
// references. Game code reads them with `readInput("<parameter>.<role>", i)`, resolved from the item's sources, which
// never change once the item exists.
import type { InputRef } from "@erp4/jobs";
import { AUDIO_GENERATE_JOB_TYPE, AUDIO_PROVIDER_BASIS_KEY, type FrozenAudio } from "@erp4/mod-audio";
import { type FrozenImageProvider, IMAGE_PROVIDER_BASIS_KEY, IMAGES_GENERATE_JOB_TYPE } from "@erp4/mod-images";
import {
  AppError,
  IMAGE_REFERENCES_BASIS_KEY,
  type ImageReferenceGrant,
  IMAGE_REFERENCE_MEDIA_TYPE as REFERENCE_MEDIA_TYPE,
  type Tx,
} from "@erp4/platform";
import type { AttachedInputRole, GameDeclaration } from "@erp4/sdk";
import type { ProductionDeps } from "./ports.ts";

export interface Attached {
  readonly inputs: InputRef[];
  /** The digests of the attached items, item by item (one per distinct item). */
  readonly grants: ImageReferenceGrant[];
}

/** The ids of `role`'s sources of `itemId`, in position order. */
export async function attachedIds(
  tx: Tx,
  deps: ProductionDeps,
  gameId: string,
  itemId: string,
  source: string,
): Promise<string[]> {
  return (await deps.items.directSources(tx, gameId, [itemId]))
    .filter((s) => s.item_id === itemId && s.role === source)
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
    .map((s) => s.source_item_id);
}

/** Binds and locks the attached inputs of one Job's parameters (the referenced items themselves are already locked). */
export async function attachInputs(
  tx: Tx,
  deps: ProductionDeps,
  gameId: string,
  roles: readonly AttachedInputRole[],
  params: Readonly<Record<string, unknown>>,
): Promise<Attached> {
  const bound: { role: AttachedInputRole; ids: string[] }[] = [];
  for (const role of roles) {
    const value = params[role.parameter];
    if (typeof value !== "string") continue;
    bound.push({ role, ids: await attachedIds(tx, deps, gameId, value, role.source) });
  }
  const ids = [...new Set(bound.flatMap((b) => b.ids))];
  if (ids.length === 0) return { inputs: [], grants: [] };
  // A live item's sources are held by it (ADR-0020 §2): they can only be gone when the item itself was deleted
  // meanwhile; the lock settles it like any input.
  const alive = new Set((await deps.items.lockAlive(tx, gameId, ids)).map((a) => a.id));
  const gone = ids.filter((id) => !alive.has(id));
  if (gone.length > 0) throw new AppError("ITEM_DELETED", { detail: gone.join(", ") });
  await deps.items.requireApproved(tx, gameId, ids);
  const facts = new Map((await deps.items.facts(tx, gameId, ids)).map((f) => [f.id, f]));
  // The reference channel sends PNG files only (ADR-0042 §6): other attached items (a sound style's reference audio) are
  // locked and recorded as inputs but neither granted nor counted against the image model.
  const png = ids.filter((id) => facts.get(id)?.content.media_type === REFERENCE_MEDIA_TYPE);
  return {
    inputs: bound.flatMap(({ role, ids: of }) => of.map((id) => ({ role: role.role, ref_kind: "ITEM", ref_id: id }))),
    grants: png.map((id) => ({ item_id: id, sha256: facts.get(id)?.content.sha256 as string })),
  };
}

/**
 * Specified references (ADR-0042 §6, source roles declared `reference`): the items a Job binds directly in those roles
 * (already locked as parameters), in role order then position order, PNG only. They go ahead of the attached ones.
 */
export async function specifiedReferences(
  tx: Tx,
  deps: ProductionDeps,
  gameId: string,
  roles: readonly string[],
  params: Readonly<Record<string, unknown>>,
): Promise<ImageReferenceGrant[]> {
  const ids = [
    ...new Set(
      roles.flatMap((role) => {
        const value = params[role];
        return typeof value === "string" ? [value] : Array.isArray(value) ? value.map(String) : [];
      }),
    ),
  ];
  if (ids.length === 0) return [];
  const facts = new Map((await deps.items.facts(tx, gameId, ids)).map((f) => [f.id, f]));
  const notPng = ids.filter((id) => facts.get(id)?.content.media_type !== REFERENCE_MEDIA_TYPE);
  if (notPng.length > 0)
    throw new AppError("IMAGE_REFERENCE_MEDIA_TYPE", {
      detail: `指定参考 ${notPng.join(", ")} 不是 ${REFERENCE_MEDIA_TYPE}`,
    });
  return ids.map((id) => ({ item_id: id, sha256: facts.get(id)?.content.sha256 as string }));
}

/** Specified references first, then the attached ones; one grant per digest. */
export const mergeGrants = (...lists: readonly (readonly ImageReferenceGrant[])[]): ImageReferenceGrant[] => [
  ...new Map(lists.flat().map((g) => [g.sha256, g])).values(),
];

/** Which module's model the granted references go to (ADR-0042 §6): their frozen model is the one to check. */
export type ReferenceConsumer = "IMAGES" | "AUDIO";

/**
 * The consumer of the references a game Job type grants: the module whose generator its call closure (the type and every
 * descendant through `child_types`) reaches; `images.generate` unless it reaches only `audio.generate`.
 */
export function consumerOf(game: GameDeclaration, jobType: string): ReferenceConsumer {
  const children = new Map(game.jobs.map((j) => [j.type, "child_types" in j ? j.child_types : []]));
  const seen = new Set<string>();
  const reached = new Set<string>();
  const pending = [jobType];
  for (let type = pending.pop(); type !== undefined; type = pending.pop()) {
    reached.add(type);
    if (seen.has(type)) continue;
    seen.add(type);
    pending.push(...(children.get(type) ?? []));
  }
  return reached.has(AUDIO_GENERATE_JOB_TYPE) && !reached.has(IMAGES_GENERATE_JOB_TYPE) ? "AUDIO" : "IMAGES";
}

/**
 * The basis part granting `grants` to `images.generate` (ADR-0042 §6). The root's grant covers the whole tree: a Job
 * under a root that already granted references may only use some of them (a batch grants all its entries' at once).
 * Before anything is bought, the consumer's frozen model must take the largest single Job's references (`largest`): the
 * image model for a generator of images; for audio the root does not know its children's type yet, so it checks that
 * some frozen pair's model can take them (`audio.generate` checks its own type exactly at its admission).
 */
export async function grantReferences(
  tx: Tx,
  deps: ProductionDeps,
  gameId: string,
  grants: readonly ImageReferenceGrant[],
  largest: number,
  inherited: Readonly<Record<string, unknown>> | null,
  consumer: ReferenceConsumer,
): Promise<Record<string, unknown>> {
  if (grants.length === 0) return {};
  const granted = inherited?.[IMAGE_REFERENCES_BASIS_KEY] as readonly ImageReferenceGrant[] | undefined;
  if (granted !== undefined) {
    const outside = grants.filter((g) => !granted.some((x) => x.sha256 === g.sha256));
    if (outside.length > 0)
      throw new AppError("IMAGE_REFERENCE_NOT_GRANTED", {
        detail: `参考 ${outside.map((g) => g.item_id).join(", ")} 不在根 Job 绑定的参考里`,
      });
  }
  if (consumer === "AUDIO") {
    const frozen =
      (inherited?.[AUDIO_PROVIDER_BASIS_KEY] as FrozenAudio | undefined) ??
      (await deps.audio.frozenProviders(tx, gameId));
    if (!deps.audio.canTakeReferences(frozen, largest))
      throw new AppError("AUDIO_MODEL_UNSUPPORTED", { detail: `冻结的音频模型都不能带 ${largest} 张图片参考` });
  } else {
    const frozen =
      (inherited?.[IMAGE_PROVIDER_BASIS_KEY] as FrozenImageProvider | undefined) ??
      (await deps.images.frozenProvider(tx, gameId));
    deps.images.checkModel(frozen, { references: largest, transparent: false });
  }
  return granted === undefined ? { [IMAGE_REFERENCES_BASIS_KEY]: grants } : {};
}
