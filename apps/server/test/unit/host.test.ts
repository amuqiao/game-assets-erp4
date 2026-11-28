import { expect, test } from "vitest";
import { GAMES, MODULES } from "../../host/index.ts";

test("host lists the registered modules and games", () => {
  expect(MODULES.map((m) => m.module.name)).toEqual(["jobs", "games"]);
  expect(MODULES.map((m) => m.packageName)).toEqual(["@erp4/jobs", "@erp4/mod-games"]);
  expect(GAMES.map((g) => g.id)).toEqual(["example"]);
});
