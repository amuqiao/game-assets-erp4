import { chromium } from "/Users/admin/Code/Game/other/game-assets-erp4/apps/web/node_modules/@playwright/test/index.mjs";
const out = "/private/tmp/claude-501/-Users-admin-Code-Game-other-game-assets-erp4/27ee6842-bbd5-47c9-86bb-145090babdaf/scratchpad/shots/level";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto("http://127.0.0.1:5400/games/bead-bus2/items");
await page.waitForLoadState("networkidle");
await page.getByRole("tab", { name: /关卡/ }).click();
await page.waitForTimeout(1500);
await page.locator(".ant-table-row").first().locator("a, .ant-typography").first().click();
await page.waitForTimeout(3000);
const body = page.locator(".ant-drawer-body").first();
const shoot = async (tag) => {
  const h = await body.evaluate((el) => el.scrollHeight);
  console.log(tag, h);
  for (let y = 0, i = 1; y < h && i <= 12; y += 820, i++) {
    await body.evaluate((el, y) => { el.scrollTop = y; }, y);
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${out}/${tag}-${String(i).padStart(2,"0")}.png` });
  }
};
await shoot("a-default");
// 展开全部折叠
for (let round = 0; round < 4; round++) {
  const heads = body.locator(".ant-collapse-item:not(.ant-collapse-item-active) > .ant-collapse-header");
  const n = await heads.count();
  if (n === 0) break;
  for (let i = n - 1; i >= 0; i--) { await heads.nth(i).click().catch(() => {}); await page.waitForTimeout(150); }
  await page.waitForTimeout(800);
}
await body.evaluate((el) => { el.scrollTop = 0; });
await shoot("b-expanded");
await browser.close();
