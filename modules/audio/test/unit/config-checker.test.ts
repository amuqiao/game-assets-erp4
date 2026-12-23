// AUDIO_PROVIDER_NOT_SET as a configuration problem (Y2; ADR-0013 §3): only games whose Job types reach
// audio.generate through child_types are reported, and only while their provider is unset.
import type { Tx } from "@erp4/platform";
import type { GameDeclaration } from "@erp4/sdk";
import { expect, test } from "vitest";
import { audioProviderChecker, buysAudio } from "../../interface/config-checker.ts";

function game(id: string, jobs: { type: string; child_types?: string[] }[]): GameDeclaration {
  return { id, jobs } as unknown as GameDeclaration;
}

const painter = game("painter", [
  { type: "art.batch", child_types: ["example.art_draw"] },
  { type: "example.art_draw", child_types: ["audio.generate"] },
  { type: "art.loop", child_types: ["art.loop"] },
]);
const counter = game("counter", [
  { type: "card_lab.card_draw" },
  { type: "card.loop", child_types: ["card.loop", "card_lab.card_draw"] },
]);

test("a game buys audio when any Job type reaches audio.generate, however deep; cycles end", () => {
  expect(buysAudio(painter)).toBe(true);
  expect(buysAudio(counter)).toBe(false);
  expect(buysAudio(game("empty", []))).toBe(false);
});

test("reported once, on the game's audio settings, only for a game that buys audio and has no provider", async () => {
  const set = new Set<string>();
  const games = [painter, counter];
  const checker = audioProviderChecker({
    registry: { game: (id) => games.find((g) => g.id === id) },
    settings: { get: async (_tx, id) => (set.has(id) ? ({ game_id: id } as never) : undefined) },
  });
  const tx = {} as Tx;
  expect(checker.code).toBe("AUDIO_PROVIDER_NOT_SET");
  expect(await checker.check(tx, "painter")).toEqual([
    expect.objectContaining({ object: { kind: "AUDIO_SETTINGS", id: "painter", name: "音频设置" } }),
  ]);
  expect(await checker.check(tx, "counter")).toEqual([]);
  set.add("painter");
  expect(await checker.check(tx, "painter")).toEqual([]);
});
