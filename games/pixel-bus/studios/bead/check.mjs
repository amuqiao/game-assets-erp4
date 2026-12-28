// 真实浏览器调用已登记的工具，拦截实际写入。原料锁与落件另由隔离的 host 集成测试覆盖。
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { artworkPng } from "../../src/server/art/artwork-file.ts";
import { GAME_ID, JOB_NAMESPACE } from "../../src/shared/game.ts";
import { SIZE_PRESETS } from "../../src/shared/sizes.ts";

const browser = await chromium.launch({ channel: "chrome" });
const errors = [];
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    permissions: ["clipboard-read", "clipboard-write"],
  });
  page.setDefaultTimeout(6500);
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = "http://127.0.0.1:5400";
  let posted;
  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path.endsWith("/jobs")) {
      posted = req.postDataJSON();
      assert(req.headers()["idempotency-key"]);
      const validated = await route.fetch({ url: `${req.url()}?validate_only=true` });
      assert.equal(validated.status(), 200, await validated.text());
      return route.fulfill({ json: { id: "preview-only" } });
    }
    if (req.method() === "GET" || path.endsWith(":search") || path.endsWith("items:count") || path.endsWith(":call"))
      return route.continue();
    throw Error(`Unexpected write ${path}`);
  });
  await page.goto(`${origin}/games/${GAME_ID}/items`);
  const entry = page.locator("nav").getByRole("link", { name: "拼豆工作台" });
  const [studio] = await Promise.all([page.waitForEvent("popup"), entry.click()]);
  await studio.locator("#stage").waitFor();
  assert.equal(studio.url(), `${origin}/studios/${GAME_ID}/bead/index.html`);
  await studio.close();
  await page.goto(`${origin}/games/${GAME_ID}/studios`);
  await page.getByText("拼豆工作台", { exact: true }).first().waitFor();
  await page.goto(`${origin}/studios/${GAME_ID}/bead/index.html`);
  const grid = { rows: Array.from({ length: 52 }, (_, i) => "afjJBY"[i % 6].repeat(38)) };
  const edge = grid.rows[0][0];
  const rows = grid.rows.map((r) => edge.repeat(5) + r + edge.repeat(5));
  const extra = Array(5).fill(edge.repeat(48));
  const png = artworkPng({ width: 48, height: 62, rows: [...extra, ...rows, ...extra] });
  const find = (id) => page.locator(`#${id}`);
  const ready = () =>
    page.waitForFunction(() => ["通过准入", "未通过"].includes(document.querySelector("#status").textContent));
  await find("files").setInputFiles({ name: "fixture.png", mimeType: "image/png", buffer: Buffer.from(png) });
  await ready();
  assert.equal(await find("x").inputValue(), "5");
  assert.equal(await find("y").inputValue(), "5");
  assert(await find("submit").isDisabled());
  await find("source").fill("本地夹具");
  await find("copy").click();
  const read = async () => JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
  const request = await read();
  assert.equal(request.type, `${JOB_NAMESPACE}.art_process`);
  assert.equal(request.params.image, Buffer.from(png).toString("base64"));
  await find("submit").click();
  await page.locator('#message a[href$="/preview-only"]').waitFor();
  assert.deepEqual(posted, request);
  assert(await find("submit").isDisabled());
  for (const p of SIZE_PRESETS) {
    await page.locator(`#sizes [data-key="${p.key}"]`).click();
    await ready();
    assert.deepEqual(await find("result").evaluate((c) => [c.width, c.height]), [p.width, p.height]);
  }
  await find("center").click();
  const box = await find("frame").boundingBox();
  const start = box.x + box.width / 2,
    top = box.y + box.height / 2;
  await page.mouse.move(start, top);
  await page.mouse.down();
  await page.mouse.move(start + (box.width * 2) / 38, top);
  await page.mouse.up();
  assert.equal(await find("x").inputValue(), "7");
  await find("frame").press("ArrowLeft");
  assert.equal(await find("x").inputValue(), "6");
  await find("suggest").click();
  await page.locator("#choices button").first().waitFor();
  assert.equal(await page.locator("#choices button").count(), 3);
  await page.locator("#choices button").last().click();
  await ready();
  await find("plus").click();
  assert((await find("frame").boundingBox()).width > box.width);
  await find("fit").click();
  await find("grid").uncheck();
  assert.equal(await find("board").getAttribute("class"), "");
  await page.locator(".peek").first().click();
  assert(await find("inspect").isVisible());
  await page.locator("#inspect [data-close]").click();
  await find("compare").click();
  assert.equal(await page.locator("#pair img").count(), 2);
  await page.locator("#inspect [data-close]").click();
  await find("center").click();
  await ready();
  const tool = async (name) => page.locator(`[data-tool="${name}"]:is(button)`).click();
  const cell = async (x, y) => {
    const b = await find("frame").boundingBox();
    await page.mouse.click(b.x + ((x + 0.5) * b.width) / 38, b.y + ((y + 0.5) * b.height) / 52);
  };
  await tool("pick");
  await cell(1, 1);
  assert.equal(await page.locator("#tools [aria-pressed=true]").textContent(), "画笔");
  assert.match(await find("ink").textContent(), /^f/);
  await cell(0, 0);
  await ready();
  assert(await find("x").isDisabled());
  await find("copy").click();
  const edited = await read();
  assert.deepEqual(edited.params.edits, [{ x: 0, y: 0, color: "f" }]);
  await find("undo").click();
  await ready();
  assert(await find("x").isEnabled());
  await find("redo").click();
  await ready();
  await find("submit").click();
  await page.locator('#message a[href$="/preview-only"]').waitFor();
  assert.deepEqual(posted, edited);
  await find("codes").check();
  assert((await find("frame").boundingBox()).width >= 38 * 12);
  await find("fit").click();
  await tool("pan");
  const original = await find("board").boundingBox();
  await page.mouse.move(start, top);
  await page.mouse.down();
  await page.mouse.move(start + 38, top + 32);
  await page.mouse.up();
  assert.equal((await find("board").boundingBox()).x, original.x + 38);
  assert.equal(await find("x").inputValue(), "5");
  await page.reload();
  await find("drafts").click();
  await page.locator("#records button").first().click();
  await ready();
  await find("copy").click();
  assert.deepEqual(await read(), edited);
  await find("undo").click();
  await ready();
  await tool("fill");
  await cell(0, 1);
  await ready();
  await find("copy").click();
  assert.equal((await read()).params.edits.length, 38);
  await find("undo").click();
  await ready();
  await tool("select");
  await cell(0, 1);
  await tool("replace");
  await cell(0, 1);
  await ready();
  await find("copy").click();
  assert.equal((await read()).params.edits.length, 1);
  await find("undo").click();
  await ready();
  await find("deselect").click();
  await tool("eraser");
  await cell(0, 0);
  await ready();
  assert.equal(await find("status").textContent(), "未通过");
  await find("undo").click();
  await ready();
  await page.locator("[data-kind=artwork]").click();
  const response = page.waitForResponse(
    (r) => r.url().includes("items:search") && r.request().postData()?.includes("s38x52"),
  );
  await find("filterSize").selectOption("s38x52");
  assert((await response).ok());
  for (const type of ["jpeg", "webp"]) {
    const data = await page.evaluate((type) => {
      const c = document.createElement("canvas");
      c.width = 480;
      c.height = 620;
      c.getContext("2d").drawImage(document.querySelector("#result"), 0, 0, 480, 620);
      return c.toDataURL("image/" + type).split(",")[1];
    }, type);
    await find("files").setInputFiles({
      name: "fixture-" + type + "." + type,
      mimeType: "image/" + type,
      buffer: Buffer.from(data, "base64"),
    });
    await page.waitForFunction(
      (type) => document.querySelector(".tile[aria-pressed=true]")?.title === `fixture-${type}.png`,
      type,
    );
    await page.waitForFunction(() => document.getElementById("dimensions").textContent.endsWith("× 320 px"));
    await ready();
    assert(await find("map").isChecked());
    assert.equal(await find("scale").inputValue(), "6");
    assert(await find("result").isVisible());
  }
  if (process.argv[2]) {
    const previous = await page.locator(".tile").count();
    await find("files").setInputFiles(process.argv[2]);
    await page.waitForFunction((n) => document.querySelectorAll(".tile").length > n, previous);
    const count = (await page.locator(".tile").count()) - previous;
    for (let i = 0; i < count; i++) {
      const selected = page.locator(".tile").nth(i);
      await selected.click();
      await page.waitForFunction(
        (n) => document.querySelectorAll(".tile")[n].getAttribute("aria-pressed") === "true",
        i,
      );
      await ready();
      assert.equal(await find("dimensions").innerText(), "48 × 62 px");
      assert.equal(await find("result").isVisible(), true);
      assert(await selected.evaluate((b) => b.scrollHeight <= b.clientHeight + 1));
    }
    console.log("checked master PNGs:", count);
  }
  assert.deepEqual(errors, []);
  console.log("PASS: preview, CLI payload, validate_only, five sizes, drag, keyboard, candidates, zoom, grid");
} finally {
  await browser.close();
}
