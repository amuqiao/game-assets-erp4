import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gameErrorPrefix, jobNamespace } from "@erp4/sdk/naming";
import { expect, test } from "vitest";
import { pixelBusGame } from "../../module.ts";
import { GAME_ID, JOB_NAMESPACE } from "../../src/shared/game.ts";

const root = new URL("../../", import.meta.url).pathname;

test("derived names come from the platform naming rules", () => {
  expect(JOB_NAMESPACE).toBe(jobNamespace(GAME_ID));
  expect(pixelBusGame.id).toBe(GAME_ID);
  for (const error of pixelBusGame.errors ?? [])
    expect(error.code.startsWith(`${gameErrorPrefix(GAME_ID)}_`)).toBe(true);
});

test("every Job type lives in the game's namespace", () => {
  for (const job of pixelBusGame.jobs) expect(job.type.startsWith(`${JOB_NAMESPACE}.`)).toBe(true);
});

// builder.json 与 title-runner.py 参与封存摘要，不能改成引用 GAME_ID，只在这里核对一致。
test("sealed builders carry the game id", () => {
  const dirs = readdirSync(join(root, "builders"), { withFileTypes: true }).filter((e) => e.isDirectory());
  const specs = dirs.map((d) => join(root, "builders", d.name, "builder.json")).filter((p) => exists(p));
  expect(specs.length).toBeGreaterThan(0);
  for (const path of specs) expect(JSON.parse(readFileSync(path, "utf8")).game_id, path).toBe(GAME_ID);
  const runner = readFileSync(join(root, "builders/title-runner.py"), "utf8");
  expect(runner).toContain(`"game_id": "${GAME_ID}"`);
});

function exists(path: string): boolean {
  try {
    readFileSync(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}
