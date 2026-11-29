// The registries built before phase 2 and callable once frozen (ADR-0013 §2「装配前建、冻结后可调用」): every call before
// the freeze throws (a wiring error), the freeze happens once, and afterwards holders gather every checker of the kind,
// trash kinds are found by name and configuration problems come ordered by code.
import { expect, test } from "vitest";
import { createPlatformRegistries, type TrashKind, type Tx } from "../../src/index.ts";

const tx = {} as Tx;
const trashKind = (kind: string): TrashKind => ({
  kind,
  restoreAfter: [],
  list: async () => ({ entries: [], total: 0 }),
  order: async (_tx, _game, ids) => ids,
  restore: async () => null,
  purge: async () => {},
});

test("every call before the freeze throws, empty requests included", async () => {
  const registries = createPlatformRegistries();
  await expect(registries.references.holders(tx, "ITEM", [])).rejects.toThrow(/not frozen/);
  expect(() => registries.trash.all()).toThrow(/not frozen/);
  expect(() => registries.trash.get("ITEM")).toThrow(/not frozen/);
  await expect(registries.configIssues.issues(tx, "g")).rejects.toThrow(/not frozen/);
});

test("after the freeze: holders of the kind from every checker, kinds by name, issues by code; frozen once", async () => {
  const registries = createPlatformRegistries();
  registries.freeze({
    referenceCheckers: [
      {
        kind: "ITEM",
        check: async (_tx, ids) => ids.map((id) => ({ id, holder: { kind: "JOB", id: "j", name: "J" } })),
      },
      { kind: "ALBUM", check: async () => [{ id: "x", holder: { kind: "ITEM", id: "i", name: "I" } }] },
      { kind: "ITEM", check: async () => [{ id: "a", holder: { kind: "ALBUM", id: "b", name: "B" } }] },
    ],
    trashKinds: [trashKind("ITEM"), trashKind("ALBUM")],
    configCheckers: [
      { code: "Z_LAST", check: async () => [{ title: "z", detail: null, object: null }] },
      {
        code: "A_FIRST",
        check: async (_tx, gameId) => [
          { title: `a ${gameId}`, detail: "d", object: { kind: "PRODUCT", id: "p", name: "P" } },
        ],
      },
    ],
  });
  expect(await registries.references.holders(tx, "ITEM", ["a"])).toEqual([
    { id: "a", holder: { kind: "JOB", id: "j", name: "J" } },
    { id: "a", holder: { kind: "ALBUM", id: "b", name: "B" } },
  ]);
  expect(await registries.references.holders(tx, "ITEM", [])).toEqual([]);
  expect(registries.trash.all().map((t) => t.kind)).toEqual(["ITEM", "ALBUM"]);
  expect(registries.trash.get("ALBUM")?.kind).toBe("ALBUM");
  expect(registries.trash.get("SHARE")).toBeUndefined();
  expect(await registries.configIssues.issues(tx, "g")).toEqual([
    { code: "A_FIRST", title: "a g", detail: "d", object: { kind: "PRODUCT", id: "p", name: "P" } },
    { code: "Z_LAST", title: "z", detail: null, object: null },
  ]);
  expect(() => registries.freeze({ referenceCheckers: [], trashKinds: [], configCheckers: [] })).toThrow(
    /frozen already/,
  );
});
