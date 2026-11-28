// ADR-0015 §6 and its M1 conclusion: a canceled workflow must never run again, so the engine never resumes, forks or
// rewinds workflows. (Biome already keeps DBOS imports inside packages/jobs.)
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

const SRC = new URL("../../src/", import.meta.url).pathname;
const BANNED = /\b(resumeWorkflow|forkWorkflow|rewindWorkflows?)\b/;

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(dir, entry.name)) : entry.name.endsWith(".ts") ? [join(dir, entry.name)] : [],
  );
}

test("the engine never calls resume, fork or rewind on workflows", () => {
  const offenders = files(SRC).filter((file) =>
    readFileSync(file, "utf8")
      .split("\n")
      .some((line) => !line.trimStart().startsWith("//") && BANNED.test(line)),
  );
  expect(offenders).toEqual([]);
});
