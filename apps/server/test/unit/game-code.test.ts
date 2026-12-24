import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { gameCodeVersion } from "../../host/game-code.ts";

test("game version covers entry, runtime code, algorithms and data but ignores UI and compiler output", ({
  onTestFinished,
}) => {
  const root = mkdtempSync(join(tmpdir(), "erp-game-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ["src/shared", "src/server", "player", "test"]) mkdirSync(join(root, dir), { recursive: true });
  const version = () => gameCodeVersion(root);
  expect(version).toThrow();
  writeFileSync(join(root, "module.ts"), "v1");
  let last = version();
  for (const file of [
    "module.ts",
    "src/shared/algo.ts",
    "src/server/entry.ts",
    "src/server/data.json",
    "src/server/pool.txt",
  ]) {
    writeFileSync(join(root, file), "new");
    expect(version()).not.toBe(last);
    last = version();
  }
  for (const file of [
    "src/shared/tsconfig.tsbuildinfo",
    "src/server/README.md",
    "player/app.ts",
    "test/example.test.ts",
  ])
    writeFileSync(join(root, file), "ignore");
  expect(version()).toBe(last);
  renameSync(join(root, "src/server/pool.txt"), join(root, "src/server/new.txt"));
  expect(version()).not.toBe(last);
});
