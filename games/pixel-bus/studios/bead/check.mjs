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
  let posted,
    previewRequests = 0;
  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path.endsWith("art_crop_candidates:call")) previewRequests++;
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
  await find("cropDialog").waitFor();
  assert.equal(await page.locator(".tile[aria-pressed=true]").count(), 0);
  await find("whole").click();
  await ready();
  assert(await find("register").isDisabled());
  await find("originalUsage").selectOption("benchmark");
  assert(await find("register").isEnabled());
  assert.equal(await find("x").inputValue(), "5");
  assert.equal(await find("y").inputValue(), "5");
  assert(await find("submit").isDisabled());
  await find("source").fill("本地夹具");
  await find("copy").click();
  const read = async () => JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
  const request = await read();
  assert.equal(request.type, `${JOB_NAMESPACE}.art_process`);
  assert.equal(request.params.usage, "experiment");
  assert(await find("usage").isDisabled());
  assert.deepEqual(request.params.expected_rows, grid.rows);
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
  assert.equal(previewRequests, 0, "candidate search and edits should be local");
  await find("plus").click();
  assert((await find("frame").boundingBox()).width > box.width);
  await find("fit").click();
  await find("grid").uncheck();
  assert.equal(await find("board").getAttribute("class"), "");
  await page.locator(".peek").first().click();
  assert(await find("inspect").isVisible());
  await page.locator("#inspect [data-close]").click();
  await find("compare").click();
  const split = await find("split").boundingBox();
  await page.mouse.move(split.x + split.width / 2, split.y + split.height / 2);
  await page.mouse.down();
  await page.mouse.move(split.x + split.width * 0.2, split.y + split.height / 2);
  await page.mouse.up();
  assert(Math.abs(Number(await find("divider").inputValue()) - 20) <= 1);
  assert.deepEqual(await find("before").evaluate((c) => [c.width, c.height]), [38, 52]);
  await find("parallel").click();
  assert.equal(await page.locator("#pair img:visible").count(), 2);
  await page.locator("#inspect [data-close]").click();
  await find("center").click();
  await ready();
  const tool = async (name) => page.locator(`[data-tool="${name}"]:is(button)`).click();
  const cell = async (x, y) => {
    const b = await find("frame").boundingBox();
    await page.mouse.click(b.x + ((x + 0.5) * b.width) / 38, b.y + ((y + 0.5) * b.height) / 52);
  };
  await find("frame").hover();
  assert.equal(await page.locator("#palette .tracked").count(), 1);
  assert.equal(await page.locator("#strips>div").count(), 52);
  assert.equal(await page.locator("#measures b").count(), 8);
  assert.equal(await page.locator("#usageList button b").count(), 12);
  assert.equal(await page.locator("#delta>div").count(), 1);
  await tool("pick");
  await cell(1, 1);
  assert.equal(await page.locator("#tools [aria-pressed=true]").textContent(), "画笔");
  assert.match(await find("ink").textContent(), /^f/);
  await cell(0, 0);
  await ready();
  assert(await find("x").isEnabled(), "edited frame must support reframing");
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
  assert(await page.locator('#sizes [data-key="s24x28"]').isEnabled());
  await find("composition").selectOption("SUBJECT");
  await ready();
  assert.match(await find("summary").textContent(), /空格 1 /);
  assert.equal(await page.locator("#strips .warn").count(), 0);
  assert(await find("undo").isEnabled());
  await find("composition").selectOption("SCENE");
  await ready();
  assert.equal(await find("status").textContent(), "未通过");
  assert.match(await find("summary").textContent(), /空格 1 /);
  await page.locator('#palette button[data-key="f"]').click();
  await tool("fill");
  await cell(0, 0);
  await ready();
  await tool("frame");
  await page.locator('#sizes [data-key="s24x28"]').click();
  await ready();
  assert.equal(await find("result").evaluate((c) => c.width), 24);
  await find("drafts").click();
  await page.locator("#records button").filter({ hasText: "1 格修改" }).first().click();
  await ready();
  await find("copy").click();
  assert.equal(await find("originalUsage").inputValue(), "benchmark");
  assert.deepEqual((await read()).params.edits, edited.params.edits);
  await tool("frame");
  await find("frame").press("ArrowLeft");
  await ready();
  assert.equal(await find("x").inputValue(), "4");
  await find("copy").click();
  assert.equal((await read()).params.edits, undefined);
  await page.locator("[data-kind=artwork]").click();
  const response = page.waitForResponse(
    (r) => r.url().includes("items:search") && r.request().postData()?.includes("s38x52"),
  );
  await find("filterSize").selectOption("s38x52");
  assert((await response).ok());
  const reviewSearch = page.waitForRequest(
    (r) => r.url().includes("items:search") && r.postDataJSON().review_status === "PENDING",
  );
  await find("filterReview").selectOption("PENDING");
  await reviewSearch;
  await find("filterReview").selectOption("APPROVED");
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
    await find("cropDialog").waitFor();
    assert(await find("inputKind").isEnabled(), "image processing must be selectable for JPG and WebP");
    assert(await find("keepSize").isChecked());
    assert.match(await find("trimInfo").innerText(), /480 × 620 px/);
    await find("shrink").check();
    await find("longSide").selectOption("320");
    assert.match(await find("trimInfo").innerText(), /248 × 320 px/);
    if (type === "jpeg") await find("keepSize").check();
    await find("whole").click();
    await page.waitForFunction(
      (type) => document.querySelector(".tile[aria-pressed=true]")?.title === `fixture-${type}.png`,
      type,
    );
    assert.equal(await find("dimensions").innerText(), type === "jpeg" ? "480 × 620 px" : "248 × 320 px");
    await ready();
    assert(await find("map").isChecked());
    await find("spanScale").press("ArrowLeft");
    assert.equal(await find("scale").inputValue(), type === "jpeg" ? "10" : "5");
    await find("spanScale").press("ArrowRight");
    await ready();
    assert.equal(await find("scale").inputValue(), type === "jpeg" ? "11" : "6");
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
  await find("open").click();
  assert.match(await find("importDialog").innerText(), /预裁剪/);
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator("[data-input=pixel]").click()]);
  await chooser.setFiles({ name: "region.png", mimeType: "image/png", buffer: Buffer.from(png) });
  for (const r of [
    "4:3",
    "3:4",
    "3:2",
    "2:3",
    "16:9",
    "9:16",
    "5:4",
    "4:5",
    ...SIZE_PRESETS.map((s) => `${s.width}:${s.height}`),
  ]) {
    const [w, h] = r.split(":").map(Number);
    await find("ratio").selectOption(r);
    const k = Math.min(48 / w, 62 / h);
    assert.equal(Number(await find("trimW").inputValue()), Math.round(w * k));
    assert.equal(Number(await find("trimH").inputValue()), Math.round(h * k));
  }
  await find("ratio").selectOption("original");
  assert.equal(await find("trimW").inputValue(), "48");
  assert.equal(await find("trimH").inputValue(), "62");
  await find("ratio").selectOption("custom");
  await find("ratioW").fill("0");
  assert(await find("acceptTrim").isDisabled());
  await find("ratioW").fill("6");
  await find("ratioH").fill("5");
  assert.equal(await find("trimH").inputValue(), "40");
  await find("shrink").check();
  await find("longSide").selectOption("custom");
  await find("customSide").fill("36");
  assert.match(await find("trimInfo").innerText(), /36 × 30 px · 75%/);
  await find("customSide").fill("300");
  assert.match(await find("trimInfo").innerText(), /48 × 40 px · 100%/);
  await find("keepSize").check();
  await find("ratio").selectOption("1:1");
  assert.equal(await find("trimW").inputValue(), "48");
  assert.equal(await find("trimH").inputValue(), "48");
  const handle = await page.locator("#trimBox i").boundingBox();
  await page.mouse.move(handle.x + 7, handle.y + 7);
  await page.mouse.down();
  await page.mouse.move(handle.x - 38, handle.y - 38);
  await page.mouse.up();
  const side = Number(await find("trimW").inputValue());
  assert(side < 48 && side > 30);
  assert.equal(Number(await find("trimH").inputValue()), side);
  await find("acceptTrim").click();
  await page.getByText("region", { exact: true }).first().waitFor();
  await page.waitForFunction(
    (side) => document.querySelector("#dimensions").textContent === side + " × " + side + " px",
    side,
  );
  await ready();
  assert.equal(await page.locator("#sizes button").count(), SIZE_PRESETS.length);
  await page.waitForFunction(() => document.getElementById("saved").textContent === "已存本机");
  await page.reload();
  await find("drafts").click();
  await page.locator("#records button").filter({ hasText: "region" }).first().click();
  await ready();
  await find("recrop").click();
  await find("cropDialog").waitFor();
  assert.equal(Number(await find("trimW").inputValue()), side);
  await find("ratio").selectOption("original");
  assert.equal(await find("trimH").inputValue(), "62");
  await find("whole").click();
  await page.waitForFunction(() => document.querySelector("#dimensions").textContent === "48 × 62 px");
  await ready();
  // 拖入单图同样先在本机预览。取消不新增原料，也不覆盖当前工作图。
  const initialCount = await page.locator(".tile").count();
  const drop = async (data) =>
    page.evaluate(
      (bytes) => {
        const transfer = new DataTransfer();
        transfer.items.add(new File([new Uint8Array(bytes)], "dropped.png", { type: "image/png" }));
        document.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer }));
      },
      [...data],
    );
  // 预裁剪、输出分辨率和 PNG 字节上限分别检查，超限后不静默缩放。
  for (const noise of [false, true]) {
    const data = await page.evaluate((noise) => {
      const c = document.createElement("canvas");
      c.width = noise ? 3000 : 4800;
      c.height = noise ? 1550 : 1000;
      const g = c.getContext("2d");
      if (noise) {
        const pixels = g.createImageData(c.width, c.height);
        let seed = 42;
        for (let i = 0; i < pixels.data.length; i++) {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          pixels.data[i] = seed >>> 24;
        }
        g.putImageData(pixels, 0, 0);
      } else g.fillRect(0, 0, c.width, c.height);
      return c.toDataURL().split(",")[1];
    }, noise);
    await find("files").setInputFiles({
      name: "large.png",
      mimeType: "image/png",
      buffer: Buffer.from(data, "base64"),
    });
    await find("suggestSize").waitFor();
    assert(await find("keepSize").isChecked());
    assert(await find("whole").isDisabled());
    assert.match(await find("sizeNotice").innerText(), noise ? /超过 16 MiB/ : /4096 px/);
    await find("suggestSize").click();
    assert(await find("shrink").isChecked());
    await page.waitForFunction(() => !document.getElementById("whole").disabled);
    await find("cancelTrim").click();
  }
  await drop(png);
  await find("cropDialog").waitFor();
  const area = await find("trimArea").boundingBox();
  await page.mouse.move(area.x + 8, area.y + 8);
  await page.mouse.down();
  await page.mouse.move(area.x + area.width * 0.8, area.y + area.height * 0.8);
  await page.mouse.up();
  assert(Number(await find("trimW").inputValue()) < 48);
  await find("inputKind").selectOption("photo");
  await find("cancelTrim").click();
  assert.equal(await page.locator(".tile").count(), initialCount);
  assert.equal(await find("dimensions").innerText(), "48 × 62 px");
  const nearRows = [...extra, ...rows, ...extra];
  nearRows[8] = "aaaaaKNa" + nearRows[8].slice(8);
  await drop(artworkPng({ width: 48, height: 62, rows: nearRows }));
  await find("whole").click();
  await page.waitForFunction(() => document.getElementById("name").textContent === "dropped");
  await ready();
  await find("structure").locator("summary").click();
  const guides = () => find("guides").evaluate((c) => c.toDataURL());
  const unmarked = await guides();
  await find("locateSingles").check();
  assert.notEqual(await guides(), unmarked);
  await find("locateSingles").uncheck();
  assert.equal(await guides(), unmarked);
  const merge = page.locator("#delta button").filter({ hasText: "将 K 换为 N" });
  await merge.click();
  await ready();
  assert.equal(await merge.count(), 0);
  assert.match(await find("dirty").innerText(), /修改 1 格/);
  await find("undo").click();
  await ready();
  assert(await merge.isVisible());
  await merge.click();
  await ready();
  await find("pinFrame").click();
  await page.waitForFunction(() => document.querySelector("#plans").textContent.includes("(1)"));
  await find("frame").press("ArrowLeft");
  await ready();
  await find("pinFrame").click();
  await page.waitForFunction(() => document.querySelector("#plans").textContent.includes("(2)"));
  await page.reload();
  await find("plans").click();
  await find("planDialog").waitFor();
  const cards = page.locator("#snapshots article");
  assert.equal(await cards.count(), 2);
  assert.match(await cards.first().innerText(), /X 4 Y 5/);
  await cards.last().getByText("使用副本").click();
  await page.waitForFunction(() => document.querySelector("#dirty").textContent.includes("修改 1 格"));
  await ready();
  assert.equal(await find("x").inputValue(), "5");
  assert.equal(await merge.count(), 0);
  // 大图留在本地。采样点复现已知画面，其余像素用随机噪声覆盖，确保超过内联阈值。
  const large = await page.evaluate(async (raw) => {
    const pic = new Image();
    pic.src = "data:image/png;base64," + raw;
    await pic.decode();
    const c = document.createElement("canvas");
    c.width = 760;
    c.height = 1040;
    const ctx = c.getContext("2d");
    const data = ctx.createImageData(760, 1040);
    let seed = 42;
    for (let i = 0; i < data.data.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      data.data[i] = i % 4 === 3 ? 255 : seed >>> 24;
    }
    ctx.putImageData(data, 0, 0);
    for (let y = 0; y < 52; y++)
      for (let x = 0; x < 38; x++) ctx.drawImage(pic, x + 5, y + 5, 1, 1, x * 20 + 10, y * 20 + 10, 1, 1);
    return c.toDataURL().split(",")[1];
  }, request.params.image);
  const buffer = Buffer.from(large, "base64");
  assert(buffer.length > 512 * 1024);
  await find("files").setInputFiles({ name: "local-large.png", mimeType: "image/png", buffer });
  await find("inputKind").selectOption("photo");
  await find("whole").click();
  await page.waitForFunction(() => document.getElementById("name").textContent === "local-large");
  await ready();
  await find("source").fill("本地测试");
  await find("copy").click();
  const compact = await read();
  assert(!("image" in compact.params));
  assert.equal(compact.params.scale, 20);
  assert.deepEqual(compact.params.expected_rows, grid.rows);
  assert.equal(Buffer.from(compact.params.samples.rgba, "base64").length, 38 * 52 * 4);
  await find("submit").click();
  await page.locator('#message a[href$="/preview-only"]').waitFor();
  assert.deepEqual(posted, compact);
  assert.equal(previewRequests, 0);
  assert.deepEqual(errors, []);
  console.log("PASS: preview, CLI payload, validate_only, five sizes, drag, keyboard, candidates, zoom, grid");
} finally {
  await browser.close();
}
