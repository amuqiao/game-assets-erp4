import { expect, test } from "vitest";
import { readStudios } from "../src/lib/studios.ts";

test("local studios scope subpages to a single game and reject path escapes or duplicate IDs", () => {
  const file = "../../studios/our-game/atelier/studio.json";
  const page = { id: "material", title: "材质" };
  const read = (pages: (typeof page)[]) => readStudios({ [file]: { title: "试制", description: "本机预览", pages } });
  expect(read([page])).toMatchObject([{ gameId: "our-game", base: "/studios/our-game/atelier/", pages: [page] }]);
  expect(() => read([page, page])).toThrow();
  expect(() => read([{ ...page, id: "../other" }])).toThrow();
});
