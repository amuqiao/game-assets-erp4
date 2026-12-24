import { createRequire } from "node:module";
import { describe, expect, test } from "vitest";
import { type ReviewSample, renderArtReview } from "../../scripts/art-review-html.ts";
import { measureGrid } from "../../src/server/art/review/profile.ts";

// 使用已有 jsdom 做离线交互验证，游戏服务端的 tsconfig 不引入浏览器全局类型。
const { JSDOM } = createRequire(import.meta.url)("jsdom");
const png = "data:image/png;base64,AA==";
const row = (patch: Partial<ReviewSample> = {}): ReviewSample => ({
  round: "调优前",
  job: "job-a",
  chain: "art_pixel_openai",
  version: "s17x18@1",
  size: "17×18",
  seed: 47,
  title: "瓢虫",
  state: "SUCCEEDED",
  failure: null,
  cost: 0.01,
  unbilled: false,
  source: png,
  image: png,
  note: null,
  colors: 4,
  fidelity: 0.91,
  hit: true,
  readable: "READABLE",
  details: { seed: 47 },
  ...patch,
});
const page = (rows: ReviewSample[]) => new JSDOM(renderArtReview(rows, [], "本轮结论"), { runScripts: "dangerously" });
describe("art review HTML", () => {
  test("round, craft version and size remain separate with measured denominators", () => {
    const dom = page([
      row(),
      row({ job: "job-b", state: "FAILED", image: null, hit: null, readable: null, failure: "无法还原" }),
      row({ version: "s17x18@2" }),
      row({ round: "调优后" }),
      row({ size: "38×52" }),
    ]);
    const doc = dom.window.document;
    const groups = doc.querySelectorAll("tbody tr");
    expect(groups).toHaveLength(4);
    expect(groups[0]?.textContent).toContain("1 / 2");
    expect(groups[0]?.textContent).toContain("覆盖 1 / 2");
    expect(doc.querySelectorAll("article.sample")).toHaveLength(5);
    expect(doc.querySelector(".failure")?.textContent).toBe("无法还原");
    expect(doc.querySelector(".missing")?.textContent).toBe("未产出游戏网格");
    dom.window.close();
  });
  test("filters match both selections and reset restores every attempt", async () => {
    const dom = page([row(), row({ round: "调优后" }), row({ size: "38×52", round: "调优后" })]);
    const doc = dom.window.document;
    const size = doc.querySelector("#size-filter")!;
    const round = doc.querySelector("#round-filter")!;
    const visible = () => doc.querySelectorAll("article.sample:not([hidden])").length;
    size.value = "17×18";
    round.value = "调优后";
    round.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    expect(visible()).toBe(1);
    expect(doc.querySelectorAll("tbody tr:not([hidden])")).toHaveLength(1);
    expect(doc.querySelector("#visible-count")?.textContent).toBe("显示 1 / 3 次尝试");
    size.value = "38×52";
    round.value = "调优前";
    size.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    expect(visible()).toBe(0);
    expect(doc.querySelector("#no-results")?.hidden).toBe(false);
    doc.querySelector("form")!.reset();
    await Promise.resolve();
    expect(visible()).toBe(3);
    expect(doc.querySelector("#no-results")?.hidden).toBe(true);
    dom.window.close();
  });
  test("untrusted evidence is inert and image URLs cannot execute script", () => {
    const injected = '</script><img src=x onerror="window.injected=true">';
    const html = renderArtReview(
      [row({ title: injected, round: injected, note: injected, details: { text: injected } })],
      [{ name: injected, size: injected, image: png }],
      injected,
    );
    const dom = new JSDOM(html, { runScripts: "dangerously" });
    expect(dom.window.document.querySelectorAll("script")).toHaveLength(1);
    expect(dom.window.document.querySelectorAll("[onerror]")).toHaveLength(0);
    expect(dom.window.document.querySelector("h2")?.textContent).toBe(injected);
    expect(JSON.parse(dom.window.document.querySelector("pre")?.textContent ?? "null")).toEqual({ text: injected });
    expect(() => renderArtReview([row({ source: "javascript:alert(1)" })], [], "")).toThrow(/embedded base64 PNGs/);
    expect(() =>
      renderArtReview([], [{ name: "x", size: "x", image: "data:image/svg+xml;base64,AA==" }], ""),
    ).toThrow();
    dom.window.close();
  });
  test("the contact sheet follows filters and an absent image bill is distinct from pending", () => {
    const dom = page([row(), row({ round: "B", cost: null, unbilled: true })]);
    const doc = dom.window.document;
    const round = doc.querySelector("#round-filter");
    round.value = "B";
    round.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    expect(doc.querySelectorAll(".overview a:not([hidden])")).toHaveLength(1);
    expect(doc.querySelector(".total:last-child").textContent).toContain("0 项未确认 · 1 项无图像账单");
    doc.querySelector("#filters").reset();
    expect(doc.querySelectorAll(".overview a:not([hidden])")).toHaveLength(2);
    dom.window.close();
  });
  test("empty and wholly unmeasured experiments have explicit labels", () => {
    const empty = page([]);
    expect(empty.window.document.querySelector("#no-results")?.hidden).toBe(false);
    empty.window.close();
    const dom = page([row({ hit: null, readable: null, cost: null, fidelity: null })]);
    expect(dom.window.document.querySelector("tbody")?.textContent).toContain("未测覆盖 0 / 1");
    expect(dom.window.document.querySelector(".total:last-child")?.textContent).toContain("1 项未确认");
    dom.window.close();
  });
});

test("overlays stay attached to their reviewed job and reference, escaping the annotation source", () => {
  const mask = { source: "<script>origin</script>", reviewed: true as const, rows: ["012"] };
  const profile = measureGrid(
    { width: 3, height: 1, data: Uint8Array.from([0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255, 255]) },
    mask.rows,
  );
  const markup = renderArtReview(
    [row({ profile, mask }), row({ job: "other" }), row({ job: "failed", state: "FAILED", image: null })],
    [{ name: "file.png", image: png, size: "3×1", profile, mask }],
    "",
  );
  const dom = new JSDOM(markup);
  const doc = dom.window.document;
  expect(doc.querySelectorAll("article svg")).toHaveLength(1);
  expect(doc.querySelector(".annotation-coverage")?.textContent).toContain("成图 1/2，参考 1/1");
  expect(doc.querySelectorAll("#references svg rect")).toHaveLength(2);
  expect(doc.querySelector("svg")?.getAttribute("viewBox")).toBe("0 0 3 1");
  expect(markup).not.toContain(mask.source);
  dom.window.close();
});
