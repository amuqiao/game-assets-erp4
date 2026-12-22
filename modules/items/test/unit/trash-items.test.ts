// How restoring and purging an item judge (ADR-0020 §3, ADR-0023 §4), over in-memory stores: generation and state
// first, then sources in the trash (restore) or holders (purge); a purge removes the row, regrades what was made from
// it and marks files no row references any more; deleting judges holders the same way.
import { AppError, type Holding, type Tx } from "@erp4/platform";
import { describe, expect, test } from "vitest";
import { deleteItem } from "../../application/delete-items.ts";
import type { ItemsDeps } from "../../application/deps.ts";
import { purgeItem, restoreItem } from "../../application/trash-items.ts";
import type { ItemTrashStore, TrashItemRecord } from "../../application/trash-ports.ts";
import { PENDING_LADDER } from "../../domain/ladders.ts";
import { type Catalog, catalogOf } from "../../domain/products.ts";
import { box, card, catalog, deck } from "../fixtures/specs.ts";

const tx = {} as Tx;
const GAME = "cards";
const id = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;

interface World {
  readonly rows: Map<string, TrashItemRecord>;
  /** item → its direct sources. */
  readonly links: Map<string, string[]>;
  /** source → the role it fills (default `lead`). */
  readonly roles: Map<string, string>;
  readonly holders: Holding[];
  readonly graded: { ids: readonly string[]; grades: unknown }[];
  readonly unreferenced: string[][];
  readonly unpinned: string[];
  readonly audit: { action: string; object: { id: string; name: string } }[];
}

function record(n: number, overrides: Partial<TrashItemRecord> = {}): TrashItemRecord {
  return {
    id: id(n),
    product_id: "card",
    attributes: { name: `c${n}`, cost: 1 },
    grade: "UNGRADED",
    content_sha256: `${n}`.repeat(64).slice(0, 64),
    report_sha256: null,
    deleted_at: new Date("2026-11-29T00:00:00Z"),
    deletion_generation: 1,
    ...overrides,
  };
}

function store(world: World): ItemTrashStore {
  const read = async (_tx: Tx, _game: string, ids: readonly string[]) =>
    ids.flatMap((i) => (world.rows.has(i) ? [world.rows.get(i) as TrashItemRecord] : []));
  const derivedOf = (source: string) =>
    [...world.links].filter(([, sources]) => sources.includes(source)).map(([d]) => d);
  return {
    lock: read,
    read,
    liveDerived: async (_tx, ids) =>
      ids.flatMap((source) =>
        derivedOf(source).flatMap((d) => {
          const row = world.rows.get(d);
          return row === undefined || row.deleted_at !== null
            ? []
            : [{ source_item_id: source, id: d, product_id: row.product_id, attributes: row.attributes }];
        }),
      ),
    descendants: async (_tx, _game, ids) => {
      const found = new Set<string>();
      const walk = (source: string) => {
        for (const d of derivedOf(source)) {
          if (found.has(d)) continue;
          found.add(d);
          walk(d);
        }
      };
      ids.forEach(walk);
      return [...found].flatMap((d) => {
        const row = world.rows.get(d);
        return row === undefined ? [] : [{ id: d, product_id: row.product_id }];
      });
    },
    sourcesInTrash: async (_tx, ids) =>
      new Map(
        ids.flatMap((i) => {
          const missing = (world.links.get(i) ?? []).filter((s) => world.rows.get(s)?.deleted_at != null);
          return missing.length === 0 ? [] : [[i, missing] as const];
        }),
      ),
    purgedSources: async (_tx, ids) =>
      new Map(
        ids.flatMap((i) => {
          const gone = (world.links.get(i) ?? [])
            .filter((s) => !world.rows.has(s))
            .map((s) => ({ role: world.roles.get(s) ?? "lead", source_item_id: s }));
          return gone.length === 0 ? [] : [[i, gone] as const];
        }),
      ),
    markDeleted: async (_tx, i) => {
      const row = world.rows.get(i) as TrashItemRecord;
      const next = { ...row, deleted_at: new Date(), deletion_generation: row.deletion_generation + 1 };
      world.rows.set(i, next);
      return next;
    },
    markRestored: async (_tx, i) => {
      const next = { ...(world.rows.get(i) as TrashItemRecord), deleted_at: null };
      world.rows.set(i, next);
      return next;
    },
    remove: async (_tx, i) => void world.rows.delete(i),
    unreference: async (_tx, shas) => void world.unreferenced.push([...shas]),
    listDeleted: async () => ({ rows: [], total: 0 }),
  };
}

function setup(
  rows: TrashItemRecord[],
  links: Record<string, string[]> = {},
  holders: Holding[] = [],
  ladder: object = { source: "CODE", invalid: false, grades: [] },
  products: Catalog = catalog,
) {
  const world: World = {
    rows: new Map(rows.map((r) => [r.id, r])),
    links: new Map(Object.entries(links)),
    roles: new Map(),
    holders,
    graded: [],
    unreferenced: [],
    unpinned: [],
    audit: [],
  };
  const deps = {
    catalogs: { game: () => ({}), load: async () => products },
    trash: store(world),
    items: {
      renderDigests: async () => [],
      bakedOriginals: async () => [],
      grade: async (_tx: Tx, ids: readonly string[], grades: unknown) => {
        world.graded.push({ ids, grades });
        return new Map();
      },
    },
    ladders: { lockShare: async () => ladder },
    lifecycle: { lock: async () => [] },
    images: { unpinItems: async (_tx: Tx, ids: readonly string[]) => void world.unpinned.push(...ids) },
    audio: { unpinItems: async () => undefined },
    references: {
      holders: async (_tx: Tx, _kind: string, ids: readonly string[]) => holders.filter((h) => ids.includes(h.id)),
    },
    audit: { record: async (_tx: Tx, entry: World["audit"][number]) => void world.audit.push(entry) },
  } as unknown as ItemsDeps;
  return { world, deps };
}

async function code(work: Promise<unknown>): Promise<string> {
  try {
    await work;
  } catch (error) {
    if (error instanceof AppError) return error.code;
    throw error;
  }
  throw new Error("expected a business error");
}

describe("restore", () => {
  test("refuses an unknown id, an item in the library and a stale generation, in that order", async () => {
    const { deps } = setup([record(1), record(2, { deleted_at: null })]);
    expect(await code(restoreItem(tx, deps, GAME, { id: id(9), deletion_generation: 1 }))).toBe("NOT_FOUND");
    expect(await code(restoreItem(tx, deps, GAME, { id: id(2), deletion_generation: 1 }))).toBe("TRASH_NOT_DELETED");
    expect(await code(restoreItem(tx, deps, GAME, { id: id(1), deletion_generation: 2 }))).toBe(
      "TRASH_GENERATION_MISMATCH",
    );
  });

  test("a source in the trash refuses; a purged source (no row) does not", async () => {
    const { deps, world } = setup([record(1), record(2)], { [id(2)]: [id(1)], [id(3)]: [id(99)] });
    expect(await code(restoreItem(tx, deps, GAME, { id: id(2), deletion_generation: 1 }))).toBe("TRASH_SOURCE_MISSING");
    expect(await restoreItem(tx, deps, GAME, { id: id(1), deletion_generation: 1 })).toBeNull();
    // Its source is back: the derived item restores now (the batch's sources-first order relies on this).
    await restoreItem(tx, deps, GAME, { id: id(2), deletion_generation: 1 });
    world.rows.set(id(3), record(3));
    await restoreItem(tx, deps, GAME, { id: id(3), deletion_generation: 1 });
    expect(world.audit.map((a) => [a.action, a.object.name])).toEqual([
      ["ITEM_RESTORE", "c1"],
      ["ITEM_RESTORE", "c2"],
      ["ITEM_RESTORE", "c3"],
    ]);
    expect([...world.rows.values()].every((r) => r.deleted_at === null)).toBe(true);
  });

  test("a purged source in a role declared required_on_restore refuses with TRASH_SOURCE_PURGED (ADR-0042 §3)", async () => {
    const strict = catalogOf("cards", [
      card,
      { ...deck, sources: deck.sources.map((s) => ({ ...s, required_on_restore: s.role === "lead" })) },
      box,
    ]);
    const rows = [record(2, { product_id: "deck" }), record(3, { product_id: "deck" })];
    const { deps, world } = setup(rows, { [id(2)]: [id(98)], [id(3)]: [id(99)] }, [], undefined, strict);
    world.roles.set(id(99), "extra");
    expect(await code(restoreItem(tx, deps, GAME, { id: id(2), deletion_generation: 1 }))).toBe("TRASH_SOURCE_PURGED");
    expect(await restoreItem(tx, deps, GAME, { id: id(3), deletion_generation: 1 })).toBeNull();
  });
});

describe("purge", () => {
  test("holders refuse with holders[]: a live derived item and a registered holder", async () => {
    const job: Holding = { id: id(1), holder: { kind: "JOB", id: "j1", name: "批量" } };
    const { deps, world } = setup([record(1), record(2, { deleted_at: null })], { [id(2)]: [id(1)] }, [job]);
    const refused = await purgeItem(tx, deps, GAME, { id: id(1), deletion_generation: 1 }).catch((e: AppError) => e);
    expect(refused).toMatchObject({
      code: "ITEM_HAS_HOLDERS",
      extensions: { holders: [{ kind: "ITEM", id: id(2), name: "c2" }, job.holder] },
    });
    expect(world.rows.has(id(1))).toBe(true);
  });

  test("removes the row, regrades every item made from it down the chain, marks its files, records ITEM_PURGE", async () => {
    const { deps, world } = setup(
      [record(1, { report_sha256: "f".repeat(64) }), record(2), record(3, { deleted_at: null, product_id: "deck" })],
      { [id(2)]: [id(1)], [id(3)]: [id(2)] },
    );
    await purgeItem(tx, deps, GAME, { id: id(1), deletion_generation: 1 });
    expect(world.rows.has(id(1))).toBe(false);
    expect(world.graded.map((g) => [...g.ids].sort())).toEqual([[id(2)], [id(3)]]);
    expect(world.unreferenced).toEqual([[record(1).content_sha256, "f".repeat(64)]]);
    expect(world.unpinned).toEqual([id(1)]);
    expect(world.audit.map((a) => a.action)).toEqual(["ITEM_PURGE"]);
  });

  test("items made from it under a runtime ladder the code no longer fits are graded PENDING, as creation grades", async () => {
    const stale = {
      source: "RUNTIME",
      invalid: false,
      grades: [{ id: "x", title: "x", groups: [[{ attribute: "gone", op: "EXISTS" }]] }],
    };
    const { deps, world } = setup([record(1), record(2)], { [id(2)]: [id(1)] }, [], stale);
    await purgeItem(tx, deps, GAME, { id: id(1), deletion_generation: 1 });
    expect(world.graded).toEqual([{ ids: [id(2)], grades: PENDING_LADDER }]);
  });

  test("a stale generation refuses before anything is read about holders", async () => {
    const { deps } = setup([record(1, { deletion_generation: 3 })]);
    expect(await code(purgeItem(tx, deps, GAME, { id: id(1), deletion_generation: 2 }))).toBe(
      "TRASH_GENERATION_MISMATCH",
    );
  });
});

describe("delete", () => {
  test("a deleted item refuses with ITEM_DELETED, a held one with ITEM_HAS_HOLDERS; a free one gets generation + 1", async () => {
    const album: Holding = { id: id(2), holder: { kind: "ALBUM", id: "a1", name: "册" } };
    const { deps, world } = setup([record(1), record(2, { deleted_at: null }), record(3, { deleted_at: null })], {}, [
      album,
    ]);
    expect(await code(deleteItem(tx, deps, GAME, id(1)))).toBe("ITEM_DELETED");
    expect(await code(deleteItem(tx, deps, GAME, id(2)))).toBe("ITEM_HAS_HOLDERS");
    expect(await code(deleteItem(tx, deps, GAME, "not-an-id"))).toBe("NOT_FOUND");
    await deleteItem(tx, deps, GAME, id(3));
    expect(world.rows.get(id(3))).toMatchObject({ deletion_generation: 2 });
    expect(world.rows.get(id(3))?.deleted_at).not.toBeNull();
    expect(world.audit.map((a) => a.action)).toEqual(["ITEM_DELETE"]);
  });
});
