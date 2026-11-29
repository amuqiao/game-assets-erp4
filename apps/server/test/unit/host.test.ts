import { expect, test } from "vitest";
import { GAMES, MODULES } from "../../host/index.ts";

test("host lists the registered modules and games", () => {
  expect(MODULES.map((m) => m.module.name)).toEqual(["jobs", "games", "items", "production", "albums"]);
  expect(MODULES.map((m) => m.packageName)).toEqual([
    "@erp4/jobs",
    "@erp4/mod-games",
    "@erp4/mod-items",
    "@erp4/mod-production",
    "@erp4/mod-albums",
  ]);
  expect(GAMES.map((g) => g.id)).toEqual(["example", "card-lab"]);
});
