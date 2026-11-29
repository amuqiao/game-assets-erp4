// The api's start-up check of player builds (ADR-0029 §1): a game that declares players needs its build, every entry
// html and a manifest that still matches its sources; every problem is listed with the command that fixes it.
import { appendFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PLAYER_BUILD } from "@erp4/mod-play";
import { afterEach, beforeEach, expect, test } from "vitest";
import { playerBuilds } from "../../host/http/players.ts";
import { type PlayerBuildFixture, playerBuildFixture, TOY, toyGame } from "../fixtures/player-build.ts";

let fixture: PlayerBuildFixture;
beforeEach(() => {
  fixture = playerBuildFixture();
});
afterEach(() => fixture.remove());

const refusal = () => {
  try {
    playerBuilds([toyGame()], fixture.gamesDir);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("playerBuilds accepted the build");
};

test("a fresh build is served from games/<game>/dist/player; games without players need none", () => {
  const noPlayers = { ...toyGame(), id: "plain", players: [] };
  expect(playerBuilds([toyGame(), noPlayers], fixture.gamesDir)).toEqual([{ gameId: TOY, root: fixture.root }]);
});

test("a missing build refuses start-up and says to run pnpm players:build", () => {
  rmSync(fixture.root, { recursive: true });
  const message = refusal();
  expect(message).toContain(`games/${TOY}: no player build at ${PLAYER_BUILD.outDir}`);
  expect(message).toContain("pnpm players:build");
});

test("a missing entry html is refused", () => {
  unlinkSync(join(fixture.root, "view/index.html"));
  expect(refusal()).toContain(`player viewer has no entry ${PLAYER_BUILD.outDir}/view/index.html`);
});

test("a build older than its sources is refused, naming what changed", () => {
  appendFileSync(join(fixture.gameDir, "src/shared/index.ts"), "export const more = 2;\n");
  writeFileSync(join(fixture.gameDir, "player/new.ts"), "export {};\n");
  const message = refusal();
  expect(message).toContain("older than its sources (player/new.ts, src/shared/index.ts)");
  fixture.rebuild();
  expect(playerBuilds([toyGame()], fixture.gamesDir)).toHaveLength(1);
});

test("a missing or malformed manifest is refused", () => {
  writeFileSync(join(fixture.root, PLAYER_BUILD.manifest), "{ not json");
  expect(refusal()).toContain(`${PLAYER_BUILD.manifest} is malformed`);
  writeFileSync(join(fixture.root, PLAYER_BUILD.manifest), JSON.stringify({ files: {}, extra: true }));
  expect(refusal()).toContain(`${PLAYER_BUILD.manifest} is malformed`);
  unlinkSync(join(fixture.root, PLAYER_BUILD.manifest));
  expect(refusal()).toContain(`has no ${PLAYER_BUILD.manifest}`);
});

test("a symbolic link in the build is refused (static hosting would follow it out of the root)", () => {
  symlinkSync(join(fixture.gameDir, "src"), join(fixture.root, "escape"));
  expect(refusal()).toContain("the player build contains symbolic links: escape");
});

test("a game that declares players without a directory is refused; problems of every game are listed together", () => {
  unlinkSync(join(fixture.root, "level.html"));
  const ghost = { ...toyGame(), id: "ghost" };
  let message = "";
  try {
    playerBuilds([toyGame(), ghost], fixture.gamesDir);
  } catch (error) {
    message = (error as Error).message;
  }
  expect(message).toContain("player level has no entry");
  expect(message).toContain("games/ghost: the game declares players but its directory is missing");
});
