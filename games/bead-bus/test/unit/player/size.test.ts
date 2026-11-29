// Size budget of the players (README: 体积): what a browser downloads to open each entry, that is the html, its script
// and the chunks it preloads. Phaser is one shared chunk, so the two canvas entries cost about the same and the artwork
// viewer (no engine) stays tiny. The test builds with the player's own Vite config into a temp directory, so it never
// depends on an earlier `pnpm players:build`.
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "vite";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

/** Budgets in bytes (measured 2026-11-29: level 1 385 178 B raw and 360 272 B gzip, preview 1 382 152 / 358 867, artwork 9 729 / 4 814; about 5% headroom). */
const BUDGET = {
  level: { raw: 1_450_000, gzip: 375_000 },
  "level-preview": { raw: 1_450_000, gzip: 375_000 },
  artwork: { raw: 20_000, gzip: 8_000 },
} as const;

const playerDir = join(import.meta.dirname, "../../../player");
let out: string;

beforeAll(async () => {
  out = mkdtempSync(join(tmpdir(), "bead-bus-player-"));
  await build({
    configFile: join(playerDir, "vite.config.ts"),
    root: playerDir,
    base: "./",
    logLevel: "silent",
    build: { outDir: out, emptyOutDir: true },
  });
}, 120_000);

afterAll(() => rmSync(out, { recursive: true, force: true }));

/** The files an entry html loads: itself, its module script, and its modulepreload chunks. */
function loadedBy(entry: string): string[] {
  const html = readFileSync(join(out, `${entry}.html`), "utf8");
  const refs = [...html.matchAll(/(?:src|href)="(\.\/assets\/[^"]+)"/g)].map((m) => (m[1] as string).slice(2));
  return [`${entry}.html`, ...refs];
}

describe("player size budget", () => {
  for (const [entry, budget] of Object.entries(BUDGET))
    test(`${entry}: html, script and shared chunks stay within ${budget.raw} bytes raw and ${budget.gzip} gzipped`, () => {
      const files = loadedBy(entry);
      const bytes = files.map((file) => readFileSync(join(out, file)));
      const raw = bytes.reduce((sum, b) => sum + b.length, 0);
      const gzip = bytes.reduce((sum, b) => sum + gzipSync(b, { level: 9 }).length, 0);
      expect(raw).toBeLessThanOrEqual(budget.raw);
      expect(gzip).toBeLessThanOrEqual(budget.gzip);
      expect(files.length).toBeGreaterThan(1);
    });

  test("the artwork viewer does not load the game engine", () => {
    for (const file of loadedBy("artwork")) expect(file).not.toMatch(/phaser/);
  });

  test("every file an entry references exists in the build", () => {
    for (const file of Object.keys(BUDGET).flatMap(loadedBy)) expect(statSync(join(out, file)).isFile()).toBe(true);
  });
});
