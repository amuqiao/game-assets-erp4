// `.env.example` lists every variable the processes read: the platform's and each module's settings
// (`ERP4_<MODULE>_<KEY>`), so it is checked here, where the host's module list is known, not in the platform package.
import { readFileSync } from "node:fs";
import { loadConfig } from "@erp4/platform";
import { expect, test } from "vitest";
import { MODULES } from "../../host/index.ts";

test("the .env.example file is a valid configuration for the host's modules", () => {
  const text = readFileSync(new URL("../../../../.env.example", import.meta.url), "utf8");
  const env = Object.fromEntries(
    text
      .split("\n")
      .filter((line) => /^ERP4_[A-Z0-9_]+=/.test(line))
      .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
  );
  const modules = MODULES.flatMap(({ module }) =>
    module.settings === undefined ? [] : [{ name: module.name, settings: module.settings }],
  );
  expect(() => loadConfig(env, modules)).not.toThrow();
});
