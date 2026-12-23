// The registries built before phase 2 and callable once frozen (ADR-0013 §2「装配前建、冻结后可调用」): every call before
// the freeze throws (a wiring error), the freeze happens once, and afterwards holders gather every checker of the kind,
// trash kinds are found by name and configuration problems come ordered by code.
import { expect, test } from "vitest";
import {
  createPlatformRegistries,
  EMPTY_GAME_DATA,
  type GameData,
  gameDataProblems,
  type TrashKind,
  type Tx,
} from "../../src/index.ts";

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
    gameData: [],
    upgradeContracts: [],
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
  expect(() =>
    registries.freeze({
      referenceCheckers: [],
      trashKinds: [],
      configCheckers: [],
      gameData: [],
      upgradeContracts: [],
    }),
  ).toThrow(/frozen already/);
});

const data = (owner: string, after: string[] = []): GameData => ({
  owner,
  after,
  inventory: async () => EMPTY_GAME_DATA,
  purge: async () => {},
});

test("游戏数据按 after 排序，调用早于冻结就抛错，冻结后可按名取升级合同", () => {
  const registries = createPlatformRegistries();
  expect(() => registries.gameData.ordered()).toThrow(/not frozen/);
  expect(() => registries.upgradeContracts.get("albums")).toThrow(/not frozen/);
  registries.freeze({
    referenceCheckers: [],
    trashKinds: [],
    configCheckers: [],
    gameData: [data("jobs", ["items", "albums"]), data("items", ["albums"]), data("albums"), data("play")],
    upgradeContracts: [{ name: "albums", create: () => ({}) }],
  });
  expect(registries.gameData.ordered().map((g) => g.owner)).toEqual(["albums", "items", "jobs", "play"]);
  expect(registries.upgradeContracts.get("albums")?.name).toBe("albums");
  expect(registries.upgradeContracts.get("items")).toBeUndefined();
});

test("gameDataProblems 报告重复、未知的 after、自引用与环", () => {
  expect(gameDataProblems([data("a"), data("b", ["a"])])).toEqual([]);
  expect(gameDataProblems([data("a"), data("a")])).toEqual(["game data of a is registered twice"]);
  expect(gameDataProblems([data("a", ["zzz"])])).toEqual(["game data of a runs after unknown owner zzz"]);
  expect(gameDataProblems([data("a", ["a"])])).toEqual(["game data of a runs after itself"]);
  expect(gameDataProblems([data("a", ["b"]), data("b", ["a"])])).toEqual(["game data `after` has a cycle"]);
});
