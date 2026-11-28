import { expect, test } from "vitest";
import { games, modules } from "../../host/index.ts";

test("host lists the registered modules and games", () => {
  expect(modules.map((m) => m.id)).toEqual(["games"]);
  expect(games.map((g) => g.id)).toEqual(["example"]);
});
