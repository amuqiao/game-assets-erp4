// 设计稿导出（ADR-0002 §1「游戏设计稿」）：把 docs/design/ 下每个线框源文件（*.html）在无头浏览器里整页截图，
// 写成同名 PNG。PNG 只由本脚本生成，不手工截图。
//
// 用法（在仓库根）：
//   pnpm --filter @erp4/game-bead-bus2 design:shots
import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";

const root = resolve("docs/design");
const sources = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".html"));
if (sources.length === 0) throw new Error(`design:shots: no *.html under ${root}`);

const browser = await chromium.launch();
try {
  for (const source of sources) {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    await page.goto(pathToFileURL(join(root, source)).href);
    const out = join(root, source.replace(/\.html$/, ".png"));
    await page.screenshot({ path: out, fullPage: true });
    await page.close();
    console.log(`design:shots ${out}`);
  }
} finally {
  await browser.close();
}
