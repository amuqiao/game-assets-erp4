import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test } from "vitest";
import { inventory } from "../../local-inventory.ts";

test("counts ignored inputs once without traversing links or reading tracked research", async () => {
  const dir = mkdtempSync(join(tmpdir(), "erp4-local-"));
  try {
    const write = (path: string, data: string) => {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), data);
    };
    const git = (args: string[]) =>
      execFileSync("git", args, {
        cwd: dir,
        env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
      });
    git(["init", "-q"]);
    write(".gitignore", readFileSync(new URL("../../../.gitignore", import.meta.url), "utf8"));
    write("docs/research/notes/asset.md", "published");
    write("var/kept.md", "forced");
    git(["add", "-f", "docs/research/notes/asset.md", "var/kept.md"]);
    write(".env.local", "private-value");
    write("var/backups/credentials", "private-value");
    write("var/titles/font/sample.ttf", "font");
    write("var/unsorted/a.png", "raw");
    write("var/scratch/games/demo/one-off/model.glb", "trial");
    write("var/log/worker.log", "active");
    write("var/verify/full-tree-proof.json", "proof");
    write(".data/peer/input.mp4", "reference");
    write("games/demo/docs/research/assets/demo/sample.png", "unpublished");
    write("games/demo/docs/research/RS-01.md", "draft");
    write("games/demo/dist/player/index.js", "generated");
    write("other/large.bin", "x".repeat(100000));
    symlinkSync(join(dir, "other"), join(dir, "var/linked"));
    const result = await inventory(dir);
    expect(result.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "var/scratch/games/demo/one-off", kind: "scratch" }),
        expect.objectContaining({ path: "var/log", kind: "log" }),
        expect.objectContaining({ path: "var/verify", kind: "evidence" }),
        expect.objectContaining({ path: ".data", kind: "source" }),
        expect.objectContaining({ path: "var/backups", kind: "backup", count: 1 }),
        expect.objectContaining({ path: "var/titles", kind: "source" }),
        expect.objectContaining({ path: "var/unsorted", kind: "review" }),
        expect.objectContaining({ path: "games/demo/docs/research/assets/demo", kind: "research" }),
        expect.objectContaining({ path: "games/demo/dist", kind: "build" }),
      ]),
    );
    expect(result.rows.reduce((sum, row) => sum + row.count, 0)).toBe(12);
    expect(result.rows.reduce((sum, row) => sum + row.bytes, 0)).toBeLessThan(100000);
    expect(JSON.stringify(result)).not.toMatch(/private-value|credentials|kept.md|asset.md/);
    expect(readFileSync(join(dir, "var/unsorted/a.png"), "utf8")).toBe("raw");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
