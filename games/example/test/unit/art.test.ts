// 示例的生图 Job，经 SDK 的 `runJob` 夹具跑（与引擎同形：参数解析两次、检查点纯 JSON；ADR-0027 §7），平台类型
// `images.generate` 的子 Job 由替身按调用键给结局：买 2 挑 1 挑亮的一张、一张失败照样产出；两张都没买到是
// EXAMPLE_ART_NOT_DRAWN，花费不明或熔断时是 IMAGE_PURCHASE_HALTED；凭证据重选只读证据；批量的计划。
import type { Evidence } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import { type ChildCall, runProduction, type StubOutcome } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { artsDraw, exampleGame } from "../../module.ts";
import { brightest, brightnessOf } from "../../src/server/art.ts";

const solid = (rgb: readonly [number, number, number]) => {
  const data = new Uint8Array(4 * 4 * 3);
  for (let at = 0; at < data.length; at += 3) data.set(rgb, at);
  return encodePng({ width: 4, height: 4, data, channels: 3 });
};
const dark = solid([10, 20, 30]);
const light = solid([200, 200, 200]);
const evidence: Evidence[] = [
  { id: "e-dark", media_type: "image/png", content: dark },
  { id: "e-light", media_type: "image/png", content: light },
];
const bought = (id: string): StubOutcome => ({ result: { evidence_id: id } });
const failed = (code: string): StubOutcome => ({ failed: code });

/** 跑 `example.art_draw`，两个候选子 Job（调用键 a、b）的结局按调用键给。 */
function draw(children: Readonly<Record<"a" | "b", StubOutcome>>) {
  const images = (call: ChildCall) => children[call.callKey as "a" | "b"];
  return runProduction(
    exampleGame,
    "example.art_draw",
    { title: "海", prompt: "大海" },
    { evidence, stubs: { "images.generate": images } },
  );
}

test("brightness is the mean R + G + B; the brightest wins, the earlier on a tie", () => {
  expect(brightnessOf(dark)).toBe(60);
  expect(brightnessOf(light)).toBe(600);
  expect(
    brightest([
      { id: "x", brightness: 5 },
      { id: "y", brightness: 9 },
      { id: "z", brightness: 9 },
    ]),
  ).toEqual({ id: "y", brightness: 9 });
});

describe("example.art_draw", () => {
  test("submits two optional image children with their own prompts and keeps the brighter image", async () => {
    const run = await draw({ a: bought("e-dark"), b: bought("e-light") });
    // 只看行为：两个可选的生图子任务、各自的提示词；尺寸与质量是可调的请求参数，不在这里锁。
    expect(
      run.submitted.map(({ callKey, type, required, params }) => ({ callKey, type, required, prompt: params.prompt })),
    ).toEqual([
      { callKey: "a", type: "images.generate", required: false, prompt: "大海（候选 a）" },
      { callKey: "b", type: "images.generate", required: false, prompt: "大海（候选 b）" },
    ]);
    expect(run.steps).toEqual(["pick"]);
    expect(run.output.items).toHaveLength(1);
    expect(run.output.items[0]?.attributes).toEqual({ title: "海", brightness: 600 });
    expect(run.output.items[0]?.content).toEqual({ bytes: light, media_type: "image/png" });
  });

  test("one candidate failed: the other one becomes the picture", async () => {
    const run = await draw({ a: failed("IMAGE_PROVIDER_REJECTED"), b: bought("e-dark") });
    expect(run.output.items[0]?.attributes).toEqual({ title: "海", brightness: 60 });
  });

  test("no candidate: EXAMPLE_ART_NOT_DRAWN with both codes", async () => {
    await expect(draw({ a: failed("IMAGE_PROVIDER_REJECTED"), b: failed("IMAGE_CORRUPT") })).rejects.toMatchObject({
      code: "EXAMPLE_ART_NOT_DRAWN",
      detail: "a IMAGE_PROVIDER_REJECTED；b IMAGE_CORRUPT",
    });
  });

  test("no candidate after unknown spending or the breaker: IMAGE_PURCHASE_HALTED", async () => {
    await expect(draw({ a: failed("COST_UNKNOWN"), b: failed("IMAGE_PURCHASE_HALTED") })).rejects.toMatchObject({
      code: "IMAGE_PURCHASE_HALTED",
      detail: "a COST_UNKNOWN；b IMAGE_PURCHASE_HALTED",
    });
  });
});

describe("example.art_pick", () => {
  test("makes the picture from the evidence alone, submitting nothing", async () => {
    const run = await runProduction(
      exampleGame,
      "example.art_pick",
      { title: "暗海", evidence: "e-dark" },
      { evidence },
    );
    expect(run.submitted).toEqual([]);
    expect(run.output.items).toEqual([
      { attributes: { title: "暗海", brightness: 60 }, content: { bytes: dark, media_type: "image/png" } },
    ]);
  });

  test("evidence that is gone ends it with EVIDENCE_EXPIRED", async () => {
    await expect(
      runProduction(exampleGame, "example.art_pick", { title: "无", evidence: "e-gone" }, { evidence }),
    ).rejects.toMatchObject({ code: "EVIDENCE_EXPIRED" });
  });
});

test("example.arts_draw plans one example.art_draw per title, each with its own prompt", () => {
  if (artsDraw.kind !== "BATCH") throw new Error("batch expected");
  expect(artsDraw.entry_type).toBe("example.art_draw");
  expect(artsDraw.plan(artsDraw.params.parse({ titles: ["春", "秋"], prompt: "山" }))).toEqual([
    { title: "春", prompt: "山·春" },
    { title: "秋", prompt: "山·秋" },
  ]);
});
