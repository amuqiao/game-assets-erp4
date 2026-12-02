// `pnpm players:build` without running Vite (ADR-0029 §1): which games have a player, the symbolic-link refusal and
// the source digests written next to the output; a workspace without any player passes.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PLAYER_BUILD } from "@erp4/mod-play";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { finishBuild, playerGames, serialized } from "../../players-build.ts";

let base: string;
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "erp4-players-"));
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

function write(path: string, text: string): void {
  mkdirSync(join(base, path, ".."), { recursive: true });
  writeFileSync(join(base, path), text);
}

describe("players:build", () => {
  test("no game with a player: nothing to build", () => {
    write("games/plain/module.ts", "export {};");
    expect(playerGames(join(base, "games"))).toEqual([]);
    expect(playerGames(join(base, "no-games"))).toEqual([]);
  });

  test("a game is built when it has player/vite.config.ts", () => {
    write("games/b/player/vite.config.ts", "export default {};");
    write("games/a/player/vite.config.ts", "export default {};");
    write("games/c/player/index.html", "<!doctype html>");
    expect(playerGames(join(base, "games")).map((g) => g.name)).toEqual(["a", "b"]);
  });

  test("the digests of src/shared and player/ are written next to the output", () => {
    write("games/a/src/shared/rules.ts", "export const n = 1;");
    write("games/a/src/server/secret.ts", "server only");
    write("games/a/player/src/main.ts", "main");
    write("games/a/dist/player/index.html", "<!doctype html>");
    finishBuild({ name: "a", dir: join(base, "games/a") });
    const manifest = JSON.parse(
      readFileSync(join(base, "games/a", PLAYER_BUILD.outDir, PLAYER_BUILD.manifest), "utf8"),
    );
    expect(Object.keys(manifest.files)).toEqual(["player/src/main.ts", "src/shared/rules.ts"]);
  });

  test("a symbolic link in the output is refused", () => {
    write("games/a/dist/player/index.html", "<!doctype html>");
    write("outside.txt", "secret");
    mkdirSync(join(base, "games/a/dist/player/assets"));
    symlinkSync(join(base, "outside.txt"), join(base, "games/a/dist/player/assets/x.txt"));
    expect(() => finishBuild({ name: "a", dir: join(base, "games/a") })).toThrow(
      "a: the player build contains symbolic links: assets/x.txt",
    );
  });
});

describe("players:build --watch 的重建调度", () => {
  const deferred = () => {
    let done: () => void = () => {};
    const promise = new Promise<void>((resolve) => {
      done = resolve;
    });
    return { promise, done };
  };

  test("构建期间的多次触发合并成一次后续构建，不丢变更", async () => {
    const gates = [deferred(), deferred(), deferred()];
    let started = 0;
    const trigger = serialized(() => (gates[started++] as ReturnType<typeof deferred>).promise);
    const first = trigger();
    expect(started).toBe(1);
    void trigger();
    void trigger();
    expect(started).toBe(1);
    gates[0]?.done();
    await Promise.resolve();
    await Promise.resolve();
    expect(started).toBe(2);
    gates[1]?.done();
    await first;
    expect(started).toBe(2);
  });

  test("构建结束后的下一次触发重新构建", async () => {
    let started = 0;
    const trigger = serialized(async () => {
      started++;
    });
    await trigger();
    await trigger();
    expect(started).toBe(2);
  });
});
