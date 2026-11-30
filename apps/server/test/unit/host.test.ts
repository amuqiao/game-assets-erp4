import { expect, test } from "vitest";
import { GAMES, MODULES } from "../../host/index.ts";

test("host lists the registered modules and games", () => {
  expect(MODULES.map((m) => m.module.name)).toEqual([
    "jobs",
    "games",
    "items",
    "images",
    "texts",
    "production",
    "albums",
    "play",
    "schedules",
    "trash",
    "audit",
  ]);
  expect(MODULES.map((m) => m.packageName)).toEqual([
    "@erp4/jobs",
    "@erp4/mod-games",
    "@erp4/mod-items",
    "@erp4/mod-images",
    "@erp4/mod-texts",
    "@erp4/mod-production",
    "@erp4/mod-albums",
    "@erp4/mod-play",
    "@erp4/mod-schedules",
    "@erp4/mod-trash",
    "@erp4/mod-audit",
  ]);
  expect(GAMES.map((g) => g.id)).toEqual(["example", "card-lab", "bead-bus", "bead-bus2"]);
});
