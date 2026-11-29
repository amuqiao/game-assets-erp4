import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { changedSources, sourceDigests } from "../../src/files/source-digests.ts";

let base: string;
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "erp4-digests-"));
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

function write(path: string, text: string): void {
  mkdirSync(join(base, path, ".."), { recursive: true });
  writeFileSync(join(base, path), text);
}

describe("sourceDigests", () => {
  test("hashes every file under the directories by relative path, skipping node_modules and dist", () => {
    write("src/shared/a.ts", "a");
    write("player/src/main.ts", "b");
    write("player/node_modules/x/index.js", "x");
    write("player/dist/index.html", "old");
    write("src/server/ignored.ts", "s");
    const digests = sourceDigests(base, ["src/shared", "player", "missing"]);
    expect(Object.keys(digests)).toEqual(["player/src/main.ts", "src/shared/a.ts"]);
    expect(digests["src/shared/a.ts"]).toBe("ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb");
  });

  test("a changed, added or removed file shows up in changedSources", () => {
    write("player/a.ts", "1");
    write("player/b.ts", "2");
    const built = sourceDigests(base, ["player"]);
    expect(changedSources(built, sourceDigests(base, ["player"]))).toEqual([]);
    write("player/a.ts", "changed");
    write("player/c.ts", "new");
    rmSync(join(base, "player/b.ts"));
    expect(changedSources(built, sourceDigests(base, ["player"]))).toEqual([
      "player/a.ts",
      "player/b.ts",
      "player/c.ts",
    ]);
  });

  test("a symbolic link in the sources is refused", () => {
    write("player/a.ts", "1");
    symlinkSync(join(base, "player/a.ts"), join(base, "player/link.ts"));
    expect(() => sourceDigests(base, ["player"])).toThrow(/symbolic link/);
  });
});
