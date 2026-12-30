// The slot conditions of an album (ADR-0042 §9): which placed items fail the conditions their slot's spec means. The
// conditions are computed now from the product's declaration and checked by the items module, the same check an item
// search runs, so what is refused is what the candidate list does not show.
import type { Condition } from "@erp4/mod-items";
import type { Tx } from "@erp4/platform";
import type { GameDeclaration } from "@erp4/sdk";
import type { Album } from "../contract/schemas.ts";
import type { PublishChecks } from "../domain/rules.ts";
import type { SlotInput } from "../domain/structure.ts";
import { deliveryProblems, optionalSlotIds } from "./asset-pack.ts";
import { type AlbumsDeps, issuesError, requireGame } from "./deps.ts";
import { hasExporter } from "./operators.ts";
import type { AlbumRecord, CellRecord, SlotRecord } from "./ports.ts";

/**
 * The item conditions a slot's spec means: the product's `slot_spec.conditions`, computed now (never stored). A slot
 * without a spec, or whose product declares none, has none; the slot's product is the one of its first cell.
 */
export function slotConditions(
  game: GameDeclaration,
  productId: string | undefined,
  spec: SlotRecord["spec"],
): Album["slots"][number]["conditions"] {
  if (spec === null || productId === undefined) return [];
  const declaration = game.products.find((p) => p.id === productId)?.slot_spec;
  // The SDK's conditions are readonly values of the same shape as the contract's `Condition`.
  return declaration === undefined
    ? []
    : ([...declaration.conditions(declaration.schema.parse(spec))] as Album["slots"][number]["conditions"]);
}

export interface PlacedCell {
  readonly cell_id: string;
  readonly slot_id: string;
  readonly product_id: string;
  readonly item_id: string;
}

/** The ids of the cells whose item does not satisfy its slot's conditions (cells of slots without conditions pass). */
export async function unmetCells(
  tx: Tx,
  deps: Pick<AlbumsDeps, "items" | "registry">,
  gameId: string,
  slots: readonly Pick<SlotRecord, "id" | "spec">[],
  placed: readonly PlacedCell[],
): Promise<Set<string>> {
  const game = requireGame(deps, gameId);
  const specs = new Map(slots.map((s) => [s.id, s.spec]));
  interface Group {
    readonly product_id: string;
    readonly conditions: readonly Condition[];
    readonly cells: PlacedCell[];
  }
  const groups = new Map<string, Group>();
  for (const cell of placed) {
    const conditions = slotConditions(game, cell.product_id, specs.get(cell.slot_id) ?? null);
    if (conditions.length === 0) continue;
    const key = `${cell.product_id}\n${JSON.stringify(conditions)}`;
    const group: Group = groups.get(key) ?? { product_id: cell.product_id, conditions, cells: [] };
    group.cells.push(cell);
    groups.set(key, group);
  }
  const unmet = new Set<string>();
  for (const group of groups.values()) {
    const met = await deps.items.meetConditions(
      tx,
      gameId,
      group.product_id,
      group.conditions,
      group.cells.map((c) => c.item_id),
    );
    for (const cell of group.cells) if (!met.has(cell.item_id)) unmet.add(cell.cell_id);
  }
  return unmet;
}

/** 含未采用素材的格与那些素材。关卡等成品引用的画作是直接来源，与格内的件一起核对。 */
async function unapprovedCells(
  tx: Tx,
  deps: Pick<AlbumsDeps, "items">,
  gameId: string,
  cells: readonly CellRecord[],
): Promise<ReadonlyMap<string, readonly string[]>> {
  const placed = [...new Set(cells.flatMap((c) => (c.item_id === null ? [] : [c.item_id])))];
  if (placed.length === 0) return new Map();
  const used = new Map(placed.map((id) => [id, new Set([id])]));
  for (const s of await deps.items.directSources(tx, gameId, placed)) used.get(s.item_id)?.add(s.source_item_id);
  const all = [...new Set([...used.values()].flatMap((ids) => [...ids]))];
  const blocked = new Set(await deps.items.unapproved(tx, gameId, all));
  return new Map(
    cells.flatMap((c): [string, string[]][] => {
      const found = c.item_id === null ? [] : [...(used.get(c.item_id) ?? [])].filter((id) => blocked.has(id));
      return found.length === 0 ? [] : [[c.id, found]];
    }),
  );
}

/** What publishing checks besides the filling, read for the album's slots and cells in their order (ADR-0042 §9). */
export async function publishChecks(
  tx: Tx,
  deps: Pick<AlbumsDeps, "items" | "registry">,
  album: Pick<AlbumRecord, "game_id" | "exporter" | "manifest">,
  slots: readonly SlotRecord[],
  cells: readonly CellRecord[],
): Promise<PublishChecks> {
  const game = requireGame(deps, album.game_id);
  const index = new Map(slots.map((s, i) => [s.id, i]));
  const unmet = await unmetCells(
    tx,
    deps,
    album.game_id,
    slots,
    cells.flatMap((c) =>
      c.item_id === null ? [] : [{ cell_id: c.id, slot_id: c.slot_id, product_id: c.product_id, item_id: c.item_id }],
    ),
  );
  const unapproved = await unapprovedCells(tx, deps, album.game_id, cells);
  return {
    optionalSlotIds: optionalSlotIds(game, album, slots, cells),
    stale: slots.flatMap((s, i) => (s.state === "STALE" ? [{ slot_index: i, name: s.name }] : [])),
    unmet: cells.flatMap((c) =>
      unmet.has(c.id)
        ? [
            {
              slot_index: index.get(c.slot_id) as number,
              cell_id: c.id,
              slot_name: slots[index.get(c.slot_id) as number]?.name as string,
            },
          ]
        : [],
    ),
    unapproved: cells.flatMap((c) => {
      const found = unapproved.get(c.id);
      return found === undefined
        ? []
        : [
            {
              slot_index: index.get(c.slot_id) as number,
              cell_id: c.id,
              code: "ITEM_NOT_APPROVED",
              message:
                c.item_id !== null && found.includes(c.item_id) ? "格里的素材未采用" : "格里的件引用了未采用的素材",
              unapproved_item_ids: found,
            },
          ];
    }),
    delivery: (await deliveryProblems(tx, deps, game, album, slots, cells)).map((p) => ({
      ...(p.slot_index === undefined ? {} : { slot_index: p.slot_index }),
      ...(p.cell_id === undefined ? {} : { cell_id: p.cell_id }),
      code: p.code,
      message: p.message,
    })),
    exporter_missing: !hasExporter(game, album.exporter),
  };
}

/** 仅手工册允许显式编辑已声明的单产品规格。清除写 null，不写则保留原规格。 */
export function parseSlotSpecs(game: GameDeclaration, slots: readonly SlotInput[]): SlotInput[] {
  return slots.map((slot, index) => {
    if (slot.spec === undefined || slot.spec === null) return slot;
    const definition =
      slot.requirements.length === 1
        ? game.products.find((p) => p.id === slot.requirements[0]?.product_id)?.slot_spec
        : undefined;
    if (definition === undefined)
      throw issuesError("VALIDATION_FAILED", [
        {
          path: ["slots", index, "spec"],
          code: "NOT_ALLOWED",
          message: "只有已声明册位规格的单产品位置可以设置条件",
        },
      ]);
    const parsed = definition.schema.safeParse(slot.spec);
    if (!parsed.success)
      throw issuesError(
        "VALIDATION_FAILED",
        parsed.error.issues.map((i) => ({
          path: ["slots", index, "spec", ...i.path.map((p) => (typeof p === "symbol" ? String(p) : p))],
          code: "NOT_ALLOWED" as const,
          message: i.message,
        })),
      );
    return { ...slot, spec: parsed.data as Record<string, unknown> };
  });
}
