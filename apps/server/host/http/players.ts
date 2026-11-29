// Player builds and their static hosting (ADR-0029 §1, §3): a game that declares players must have its build at
// `games/<game>/dist/player/` with every entry html and a source digest manifest that still matches its sources, or the
// api refuses to start (`pnpm players:build`). The builds are served at `/players/<game>/**` on the local and the LAN
// listener alike, in one encapsulated scope: `@fastify/static` per game (`dotfiles: "deny"`), `@fastify/helmet` for
// the sandbox CSP, `nosniff` and `no-referrer`, and `Access-Control-Allow-Origin: *` for the sandboxed player's
// requests — on every response of the scope, 403 and 404 included (ADR-0004 M4 依赖: helmet sets its headers in the
// scope's `onRequest`, so the scope's own not-found and error handlers keep them).
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PLAYER_BUILD } from "@erp4/mod-play";
import { AppError, changedSources, sourceDigests } from "@erp4/platform";
import type { GameDeclaration } from "@erp4/sdk";
import helmet from "@fastify/helmet";
import fastifyStatic from "@fastify/static";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

/** The repository's `games/` directory: a game's package lives at `games/<game id>/` (ADR-0003). */
export const GAMES_DIR = fileURLToPath(new URL("../../../../games/", import.meta.url));

/** The prefix of every player page; no other route starts with it. */
export const PLAYERS_PREFIX = "/players/";

/** A game's checked player build, served at `/players/<gameId>/`. */
export interface PlayerBuild {
  readonly gameId: string;
  /** Absolute path of `games/<game>/dist/player`. */
  readonly root: string;
}

const Manifest = z.strictObject({ files: z.record(z.string(), z.string().regex(/^[0-9a-f]{64}$/)) });

/** Symbolic links under `dir` (static hosting would follow them out of the build root). */
function symlinksUnder(dir: string, prefix = ""): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const shown = `${prefix}${entry.name}`;
    if (entry.isSymbolicLink()) return [shown];
    return entry.isDirectory() ? symlinksUnder(join(dir, entry.name), `${shown}/`) : [];
  });
}

/** The JSON value of `text`, or undefined when it is not JSON (reported as a malformed manifest). */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const isFile = (path: string) => existsSync(path) && statSync(path).isFile();

/** What is wrong with one game's player build, or the build when nothing is. */
function checkGame(game: GameDeclaration, gamesDir: string): { problems: string[]; build?: PlayerBuild } {
  const where = `games/${game.id}`;
  const gameDir = join(gamesDir, game.id);
  if (!existsSync(gameDir)) return { problems: [`${where}: the game declares players but its directory is missing`] };
  const root = join(gameDir, PLAYER_BUILD.outDir);
  if (!existsSync(root) || !lstatSync(root).isDirectory())
    return { problems: [`${where}: no player build at ${PLAYER_BUILD.outDir}`] };
  const problems: string[] = [];
  const links = symlinksUnder(root);
  if (links.length > 0) problems.push(`${where}: the player build contains symbolic links: ${links.join(", ")}`);
  for (const player of game.players ?? [])
    if (!isFile(join(root, player.entry)))
      problems.push(`${where}: player ${player.id} has no entry ${PLAYER_BUILD.outDir}/${player.entry}`);
  const manifestPath = join(root, PLAYER_BUILD.manifest);
  if (!isFile(manifestPath)) problems.push(`${where}: the player build has no ${PLAYER_BUILD.manifest}`);
  else {
    const manifest = Manifest.safeParse(parseJson(readFileSync(manifestPath, "utf8")));
    if (!manifest.success) problems.push(`${where}: ${PLAYER_BUILD.manifest} is malformed`);
    else {
      const changed = changedSources(manifest.data.files, sourceDigests(gameDir, PLAYER_BUILD.sources));
      if (changed.length > 0)
        problems.push(`${where}: the player build is older than its sources (${changed.slice(0, 5).join(", ")})`);
    }
  }
  return problems.length > 0 ? { problems } : { problems, build: { gameId: game.id, root } };
}

/**
 * The builds of every game that declares players, checked; throws listing every problem (missing build or entry,
 * missing or stale manifest, symbolic links) and how to fix them.
 */
export function playerBuilds(games: readonly GameDeclaration[], gamesDir: string = GAMES_DIR): PlayerBuild[] {
  const builds: PlayerBuild[] = [];
  const problems: string[] = [];
  for (const game of games) {
    if ((game.players ?? []).length === 0) continue;
    const checked = checkGame(game, gamesDir);
    problems.push(...checked.problems);
    if (checked.build !== undefined) builds.push(checked.build);
  }
  if (problems.length > 0)
    throw new Error(`Player builds:\n${problems.map((p) => `  - ${p}`).join("\n")}\nRun \`pnpm players:build\`.`);
  return builds;
}

/**
 * The player pages' headers: the page runs in an opaque origin even when opened outside the workbench's sandboxed
 * iframe (`sandbox allow-scripts`, no default-src: the sandbox is the policy), never sniffs, never sends a referrer.
 * Helmet's other defaults are off: `X-Frame-Options` would stop the workbench (another origin) from framing the page,
 * `Cross-Origin-Resource-Policy: same-origin` would stop the opaque-origin page from loading its own files, HSTS means
 * nothing on plain HTTP, and the rest are legacy headers with no bearing on a sandboxed page.
 */
/**
 * Helmet's marker for "no default-src". `@fastify/helmet` re-exports helmet's `contentSecurityPolicy` on its default
 * export (index.js 153), while its type declarations put it on the named `fastifyHelmet` export.
 */
const csp = (helmet as unknown as typeof helmet.fastifyHelmet).contentSecurityPolicy;

const PLAYER_HEADERS: helmet.FastifyHelmetOptions = {
  global: true,
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: csp.dangerouslyDisableDefaultSrc,
      sandbox: ["allow-scripts"],
    },
  },
  xContentTypeOptions: true,
  referrerPolicy: { policy: "no-referrer" },
  crossOriginOpenerPolicy: false,
  crossOriginResourcePolicy: false,
  originAgentCluster: false,
  strictTransportSecurity: false,
  xDnsPrefetchControl: false,
  xDownloadOptions: false,
  xFrameOptions: false,
  xPermittedCrossDomainPolicies: false,
  xXssProtection: false,
};

/** A status-carrying framework error (`@fastify/send` answers 403 for dot files and traversal). */
const statusOf = (error: unknown) =>
  typeof error === "object" && error !== null ? (error as { statusCode?: unknown }).statusCode : undefined;

/** Serves each build at `/players/<game>/`; any other path under the prefix is a 404 with the same headers. */
export async function registerPlayers(app: FastifyInstance, builds: readonly PlayerBuild[]): Promise<void> {
  await app.register(
    async (scope) => {
      await scope.register(helmet, PLAYER_HEADERS);
      scope.addHook("onSend", async (_request, reply, payload) => {
        reply.header("access-control-allow-origin", "*");
        return payload;
      });
      // A refused path (dot file, traversal) says no more than a missing one; the root handler writes the problem.
      scope.setErrorHandler((error) => {
        throw statusOf(error) === 403 ? new AppError("NOT_FOUND") : error;
      });
      // Unknown games and paths outside a build stay in this scope, so they get its headers too.
      scope.setNotFoundHandler(() => {
        throw new AppError("NOT_FOUND");
      });
      for (const build of builds)
        await scope.register(
          async (game) => {
            await game.register(fastifyStatic, {
              root: build.root,
              prefix: "/",
              dotfiles: "deny",
              decorateReply: false,
            });
          },
          { prefix: `/${build.gameId}/` },
        );
    },
    { prefix: PLAYERS_PREFIX },
  );
}
