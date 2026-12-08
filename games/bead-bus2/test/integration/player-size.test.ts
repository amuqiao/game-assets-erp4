// 试玩器的体积上限（B2-0009 §4「体积上限写成测试」）：浏览器打开一个入口要下载的东西，即 html、它的脚本与预加载的
// 分块。Phaser 是一个共用分块，两个画布入口的代价差不多；画作查看不加载引擎，也不带共用规则，保持很小。测试用
// 试玩器自己的 Vite 配置构建到临时目录，不依赖之前的 `pnpm players:build`。
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "vite";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { beadBus2Game } from "../../module.ts";

/**
 * 上限（字节；2026-11-30 实测：试玩 1 415 638 B、gzip 370 041 B，预览 1 416 110 / 370 271，画作查看 4 673 / 2 731；
 * 留约 5% 余量，画作查看按绝对值留）。学习版（B2-0018 §8）2026-12-09 首次实测：1 473 798 B、gzip 390 632，上限 = 实测 + 5%。二创（拼豆工坊）同日首次实测：1 491 600 B、gzip 397 658，上限 = 实测 + 5%；
 * 抽出共享视图底座后学习版实测 1 477 094 / 392 348，仍在原上限内。
 */
const BUDGET = {
  level: { raw: 1_490_000, gzip: 390_000 },
  "level-learn": { raw: 1_550_000, gzip: 411_000 },
  "level-workshop": { raw: 1_567_000, gzip: 418_000 },
  "level-preview": { raw: 1_490_000, gzip: 390_000 },
  artwork: { raw: 8_000, gzip: 4_000 },
} as const;

const playerDir = join(import.meta.dirname, "../../player");
let out: string;

beforeAll(async () => {
  out = mkdtempSync(join(tmpdir(), "bead-bus2-player-"));
  await build({
    configFile: join(playerDir, "vite.config.ts"),
    root: playerDir,
    base: "./",
    logLevel: "silent",
    build: { outDir: out, emptyOutDir: true },
  });
});

afterAll(() => rmSync(out, { recursive: true, force: true }));

/** 一个入口 html 加载的文件：它自己、它的模块脚本、它预加载的分块。 */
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

  test("the budget covers exactly the entries the game declares", () => {
    const entries = (beadBus2Game.players ?? []).map((p) => p.entry.replace(/\.html$/, ""));
    expect(Object.keys(BUDGET).sort()).toEqual(entries.sort());
  });

  test("the artwork viewer loads neither the game engine nor the shared rules", () => {
    for (const file of loadedBy("artwork")) {
      expect(file).not.toMatch(/phaser/);
      expect(readFileSync(join(out, file), "utf8")).not.toMatch(/bead-bus2-level@1/);
    }
  });

  test("every file an entry references exists in the build", () => {
    for (const file of Object.keys(BUDGET).flatMap(loadedBy)) expect(statSync(join(out, file)).isFile()).toBe(true);
  });
});
