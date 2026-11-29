// A game with a player and its build in a temporary `games/` directory, laid out as `pnpm players:build` leaves it:
// `games/<game>/dist/player/` with the entry html, an asset, a dot file that must never be served, and the source
// digest manifest of `src/shared` + `player`.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PLAYER_BUILD } from "@erp4/mod-play";
import { sourceDigests } from "@erp4/platform";
import { defineGame, defineProduct, type GameDeclaration } from "@erp4/sdk";

export const TOY = "toy";

export const block = defineProduct({
  id: "block",
  title: "积木",
  attributes: [
    { name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true },
    { name: "size", title: "大小", type: "INTEGER", required: false, source: "GIVEN" },
  ],
  title_attribute: "name",
  media: { content: ["text/plain"] },
  sources: [{ role: "base", title: "底稿", product: "block", required: false }],
});

export const tower = defineProduct({
  id: "tower",
  title: "塔",
  attributes: [{ name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true }],
  title_attribute: "name",
  media: { content: ["text/plain"] },
  sources: [{ role: "floors", title: "楼层", product: "block", required: true, many: { min: 1, max: 3 } }],
});

/** The toy game: `level` plays and previews blocks and towers, `viewer` only previews blocks. */
export function toyGame(): GameDeclaration {
  return defineGame({
    id: TOY,
    title: "玩具",
    errorPrefix: "TOY",
    products: [block, tower],
    jobs: [],
    players: [
      { id: "level", title: "关卡", products: ["block", "tower"], uses: ["PLAY", "PREVIEW"], entry: "level.html" },
      { id: "viewer", title: "查看", products: ["block"], uses: ["PREVIEW"], entry: "view/index.html" },
    ],
  });
}

export interface PlayerBuildFixture {
  readonly gamesDir: string;
  readonly gameDir: string;
  /** `games/toy/dist/player`. */
  readonly root: string;
  /** Rewrites the manifest from the sources as they are now (what a fresh build does). */
  rebuild(): void;
  remove(): void;
}

export function playerBuildFixture(): PlayerBuildFixture {
  const gamesDir = mkdtempSync(join(tmpdir(), "erp4-players-"));
  const gameDir = join(gamesDir, TOY);
  const write = (path: string, text: string) => {
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, text);
  };
  write(join(gameDir, "src/shared/index.ts"), "export const rule = 1;\n");
  write(join(gameDir, "player/level.html"), "<!doctype html><title>level</title>\n");
  const root = join(gameDir, PLAYER_BUILD.outDir);
  write(
    join(root, "level.html"),
    '<!doctype html><title>level</title><script type="module" src="./assets/a.js"></script>',
  );
  write(join(root, "view/index.html"), "<!doctype html><title>view</title>");
  write(join(root, "assets/a.js"), "console.log('player');\n");
  write(join(root, ".env"), "SECRET=1\n");
  const rebuild = () =>
    writeFileSync(
      join(root, PLAYER_BUILD.manifest),
      JSON.stringify({ files: sourceDigests(gameDir, PLAYER_BUILD.sources) }),
    );
  rebuild();
  return { gamesDir, gameDir, root, rebuild, remove: () => rmSync(gamesDir, { recursive: true, force: true }) };
}
