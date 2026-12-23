// IMAGE_PROVIDER_NOT_SET as a configuration problem (Y2; ADR-0013 §3): only games whose Job types reach
// images.generate through child_types are reported, and only while their provider is unset.
import type { Tx } from "@erp4/platform";
import type { GameDeclaration } from "@erp4/sdk";
import { expect, test } from "vitest";
import { buysImages, imageProviderChecker } from "../../interface/config-checker.ts";

function game(id: string, jobs: { type: string; child_types?: string[] }[]): GameDeclaration {
  return { id, jobs } as unknown as GameDeclaration;
}

const painter = game("painter", [
  { type: "art.batch", child_types: ["example.art_draw"] },
  { type: "example.art_draw", child_types: ["images.generate"] },
  { type: "art.loop", child_types: ["art.loop"] },
]);
const counter = game("counter", [
  { type: "card_lab.card_draw" },
  { type: "card.loop", child_types: ["card.loop", "card_lab.card_draw"] },
]);

test("a game buys images when any Job type reaches images.generate, however deep; cycles end", () => {
  expect(buysImages(painter)).toBe(true);
  expect(buysImages(counter)).toBe(false);
  expect(buysImages(game("empty", []))).toBe(false);
});

test("reported once, on the game's image settings, only for a game that buys images and has no provider", async () => {
  const set = new Set<string>();
  const games = [painter, counter];
  const checker = imageProviderChecker({
    registry: { game: (id) => games.find((g) => g.id === id) },
    settings: { get: async (_tx, id) => (set.has(id) ? ({ game_id: id } as never) : undefined) },
  });
  const tx = {} as Tx;
  expect(checker.code).toBe("IMAGE_PROVIDER_NOT_SET");
  expect(await checker.check(tx, "painter")).toEqual([
    expect.objectContaining({ object: { kind: "IMAGE_SETTINGS", id: "painter", name: "生图设置" } }),
  ]);
  expect(await checker.check(tx, "counter")).toEqual([]);
  set.add("painter");
  expect(await checker.check(tx, "painter")).toEqual([]);
});
