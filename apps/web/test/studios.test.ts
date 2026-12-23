import { expect, test } from "vitest";
import { readStudios } from "../src/lib/studios.ts";

test("local studios scope subpages to a single game and reject path escapes or duplicate IDs", () => {
  const page = { id: "material", title: "材质" };
  const studio = (id: string, pages: (typeof page)[]) => ({ id, title: "试制", description: "本机预览", pages });
  const read = (games: Record<string, unknown>) => readStudios(games);
  expect(read({ "our-game": [studio("atelier", [page])] })).toMatchObject([
    { gameId: "our-game", id: "atelier", base: "/studios/our-game/atelier/", pages: [page] },
  ]);
  expect(() => read({ "our-game": [studio("atelier", [page, page])] })).toThrow();
  expect(() => read({ "our-game": [studio("atelier", [{ ...page, id: "../other" }])] })).toThrow();
  expect(() => read({ "our-game": [studio("../x", [page])] })).toThrow();
  expect(() => read({ "../game": [studio("atelier", [page])] })).toThrow();
  expect(() => read({ "our-game": [studio("atelier", [page]), studio("atelier", [page])] })).toThrow();
});
