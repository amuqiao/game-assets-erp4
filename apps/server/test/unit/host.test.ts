import { expect, test } from "vitest";
import { GAMES, MODULES } from "../../host/index.ts";

test("host registers each module and game once, with the package named after the module", () => {
  const names = MODULES.map((m) => m.module.name);
  expect(new Set(names).size).toBe(names.length);
  expect(new Set(MODULES.map((m) => m.packageName)).size).toBe(names.length);
  for (const { module, packageName } of MODULES)
    expect(packageName, module.name).toBe(module.name === "jobs" ? "@erp4/jobs" : `@erp4/mod-${module.name}`);
  const ids = GAMES.map((g) => g.id);
  expect(GAMES.length).toBeGreaterThan(0);
  expect(new Set(ids).size).toBe(ids.length);
});
