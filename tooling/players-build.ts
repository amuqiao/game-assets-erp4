// `pnpm players:build [--watch]` (ADR-0029 §1, ADR-0038 §1): builds every game's player (a game with
// `player/vite.config.ts`) into `games/<game>/dist/player/` with the game's own Vite, refuses symbolic links in the
// output (static hosting would follow them), and writes the digests of the sources it was built from next to the
// output, so the api can refuse a stale build. `--watch` (PM2 in development) does not build at start (`./run.sh up`
// already did, and a first build empties the output while the api checks it at startup, ADR-0038 §2); it rebuilds when
// a file the digests cover changes and rewrites the digests after every build. Without any player it reports so and
// exits 0.
import { existsSync, lstatSync, readdirSync, watch, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PLAYER_BUILD } from "@erp4/mod-play";
import { sourceDigests } from "@erp4/platform";

export interface PlayerGame {
  readonly name: string;
  readonly dir: string;
}

/** Games with a player build config, by directory name. */
export function playerGames(gamesDir: string): PlayerGame[] {
  if (!existsSync(gamesDir)) return [];
  return readdirSync(gamesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(gamesDir, entry.name, PLAYER_BUILD.config)))
    .map((entry) => ({ name: entry.name, dir: join(gamesDir, entry.name) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Symbolic links under `dir` (relative paths). */
export function symlinksUnder(dir: string, prefix = ""): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    const shown = `${prefix}${entry.name}`;
    if (lstatSync(path).isSymbolicLink()) return [shown];
    return entry.isDirectory() ? symlinksUnder(path, `${shown}/`) : [];
  });
}

/** Checks the output and writes the source digests into it. */
export function finishBuild(game: PlayerGame): void {
  const outDir = join(game.dir, PLAYER_BUILD.outDir);
  const links = symlinksUnder(outDir);
  if (links.length > 0) throw new Error(`${game.name}: the player build contains symbolic links: ${links.join(", ")}`);
  const manifest = { files: sourceDigests(game.dir, PLAYER_BUILD.sources) };
  writeFileSync(join(outDir, PLAYER_BUILD.manifest), `${JSON.stringify(manifest, null, 2)}\n`);
}

interface Vite {
  build(config: Record<string, unknown>): Promise<unknown>;
}

/** The game's own Vite (its devDependency), loaded from its package directory. */
async function viteOf(game: PlayerGame): Promise<Vite> {
  const require = createRequire(join(game.dir, "package.json"));
  let entry: string;
  try {
    entry = require.resolve("vite");
  } catch {
    throw new Error(`${game.name}: has ${PLAYER_BUILD.config} but no vite dependency in its package.json`);
  }
  return (await import(pathToFileURL(entry).href)) as Vite;
}

async function buildPlayer(game: PlayerGame): Promise<void> {
  const vite = await viteOf(game);
  await vite.build({
    configFile: join(game.dir, PLAYER_BUILD.config),
    root: join(game.dir, "player"),
    base: "./",
    logLevel: "warn",
    build: { outDir: join(game.dir, PLAYER_BUILD.outDir), emptyOutDir: true },
  });
  finishBuild(game);
}

/**
 * Runs `build` for a trigger, one at a time: a trigger during a build is remembered and answered by one more build
 * after it (several changes while building cost one rebuild, none is lost).
 */
export function serialized(build: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | undefined;
  let again = false;
  const trigger = async (): Promise<void> => {
    if (running !== undefined) {
      again = true;
      return running;
    }
    running = (async () => {
      try {
        do {
          again = false;
          await build();
        } while (again);
      } finally {
        running = undefined;
      }
    })();
    return running;
  };
  return trigger;
}

/** Rebuilds a game's player when a file under the digested sources changes; a failed build is reported and waits for the next change. */
function watchPlayer(game: PlayerGame): void {
  const rebuild = serialized(async () => {
    try {
      await buildPlayer(game);
      process.stdout.write(`players:build: ${game.name} rebuilt\n`);
    } catch (error) {
      process.stderr.write(`${game.name}: player build failed: ${String(error)}\n`);
    }
  });
  let timer: NodeJS.Timeout | undefined;
  for (const source of PLAYER_BUILD.sources) {
    const dir = join(game.dir, source);
    if (!existsSync(dir)) continue;
    watch(dir, { recursive: true }, () => {
      // An editor saves in bursts; one build per quiet 200 ms.
      clearTimeout(timer);
      timer = setTimeout(() => void rebuild(), 200);
    });
  }
}

if (import.meta.main) {
  const watching = process.argv.includes("--watch");
  const games = playerGames(new URL("../games/", import.meta.url).pathname);
  if (games.length === 0) process.stdout.write("players:build: no game has a player to build\n");
  for (const game of games) {
    if (watching) watchPlayer(game);
    else await buildPlayer(game);
    process.stdout.write(
      `players:build: ${game.name} → ${PLAYER_BUILD.outDir}${watching ? " (watching, no build at start)" : ""}\n`,
    );
  }
}
