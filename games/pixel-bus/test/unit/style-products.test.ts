// 风格类产品（ADR-0042 §1、§3、§6、§12）：参考图的量属性与校验；画风定版的原件、属性与报告；参考图生成在给了画风时
// 把画风的参考（随附输入 `style.references`）按顺序作 `references` 交给生图，前缀与禁止事项并入提示词。

import { createHash } from "node:crypto";
import { type Evidence, REPORT_MEDIA_TYPE, ReportDocumentSchema } from "@erp4/sdk";
import { encodePng, PngError } from "@erp4/sdk/png";
import { type ChildCall, runJob, type TestInputItem } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { pixelBusGame } from "../../module.ts";
import {
  decodeStyle,
  encodeStyle,
  measureReferenceImage,
  referenceImage,
  STYLE_MEDIA_TYPE,
  styledPrompt,
  validateReferenceImage,
  validateStyleContent,
} from "../../src/server/style/index.ts";

const png = (width: number, height: number) =>
  encodePng({ width, height, data: new Uint8Array(width * height * 4).fill(200) });

const reference = (id: string, width = 3, height = 2): TestInputItem => ({
  item_id: id,
  product: "reference_image",
  attributes: { production_usage: "production", name: `参考 ${id}`, width, height },
  content: png(width, height),
  media_type: "image/png",
});

const STYLE = { description: "暖色平涂", forbidden: "照搬竞品造型", prompt_prefix: "flat warm pixel art" };
const styleItem: TestInputItem = {
  item_id: "st-1",
  product: "style",
  attributes: { production_usage: "production", name: "暖色", label: "v1", reference_count: 2 },
  content: encodeStyle(STYLE),
  media_type: STYLE_MEDIA_TYPE,
};

const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const reportOf = (bytes: Uint8Array) => ReportDocumentSchema.parse(JSON.parse(new TextDecoder().decode(bytes)));

describe("reference_image content", () => {
  test("width and height come from the PNG; a non-PNG is refused", () => {
    const bytes = png(5, 7);
    expect(validateReferenceImage(bytes)).toEqual([]);
    expect(measureReferenceImage(bytes)).toEqual({ width: 5, height: 7 });
    expect(validateReferenceImage(new TextEncoder().encode("not a png"))[0]).toMatch(/不是可用的 PNG/);
    expect(referenceImage.importable).toBe(true);
    // Truncated input is a content error (PngError), not an out-of-bounds read.
    expect(() => measureReferenceImage(bytes.subarray(0, 20))).toThrow(PngError);
  });
});

describe("style content", () => {
  test("round-trips; extra or missing fields are refused", () => {
    expect(decodeStyle(encodeStyle(STYLE))).toEqual(STYLE);
    expect(validateStyleContent(encodeStyle(STYLE))).toEqual([]);
    const extra = new TextEncoder().encode(JSON.stringify({ ...STYLE, extra: 1 }));
    expect(validateStyleContent(extra)).toHaveLength(1);
    expect(validateStyleContent(new TextEncoder().encode("{}"))).toHaveLength(1);
  });

  test("the prompt is prefix, picture, then what to avoid; empty parts are left out", () => {
    expect(styledPrompt(null, "a cat")).toBe("a cat");
    const prompt = styledPrompt(STYLE, "a cat");
    expect(prompt.indexOf(STYLE.prompt_prefix)).toBeLessThan(prompt.indexOf("a cat"));
    expect(prompt.indexOf("a cat")).toBeLessThan(prompt.indexOf(STYLE.forbidden));
    expect(styledPrompt({ ...STYLE, forbidden: "", prompt_prefix: "" }, "a cat")).toBe("a cat");
  });
});

describe("pixel_bus.style_finalize", () => {
  test("one style item: the given texts as content, the reference count, a conclusion and a 定版 step", async () => {
    const references = [reference("r-1"), reference("r-2", 4, 4)];
    const { output } = await runJob(
      pixelBusGame,
      "pixel_bus.style_finalize",
      { name: "暖色", label: "v1", references: ["r-1", "r-2"], ...STYLE },
      { inputs: { references } },
    );
    expect(output?.items).toHaveLength(1);
    const [item] = output?.items ?? [];
    expect(item?.attributes).toEqual({ production_usage: "production", name: "暖色", label: "v1", reference_count: 2 });
    expect(item?.content.media_type).toBe(STYLE_MEDIA_TYPE);
    expect(decodeStyle(item?.content.bytes ?? new Uint8Array())).toEqual(STYLE);
    expect(item?.report?.media_type).toBe(REPORT_MEDIA_TYPE);
    const report = reportOf(item?.report?.bytes ?? new Uint8Array());
    expect(report.blocks.map((b) => (b.kind === "SECTION" ? `${b.kind}:${b.title}` : b.kind))).toEqual([
      "TABLE",
      "SECTION:定版",
    ]);
  });
});

describe("pixel_bus.reference_image_generate", () => {
  const evidence = (id: string): Evidence => ({ id, media_type: "image/png", content: png(6, 4) });
  const run = (params: Record<string, unknown>, inputs: Record<string, TestInputItem[]> = {}) => {
    const calls: ChildCall[] = [];
    return {
      calls,
      done: runJob(pixelBusGame, "pixel_bus.reference_image_generate", params, {
        inputs,
        stubs: {
          "images.generate": (call) => {
            calls.push(call);
            return { result: { evidence_id: "ev-1", model: "fake-flat" }, evidence: [evidence("ev-1")] };
          },
        },
      }),
    };
  };

  test("without a style: the prompt as given, no references; the bought image becomes the item", async () => {
    const { calls, done } = run({ name: "猫", prompt: "a cat" });
    const { output } = await done;
    expect(calls).toHaveLength(1);
    expect(calls[0]?.params).toMatchObject({ prompt: "a cat" });
    expect(calls[0]?.params).not.toHaveProperty("references");
    const [item] = output?.items ?? [];
    expect(item?.attributes).toEqual({ production_usage: "production", name: "猫" });
    expect(item?.content.media_type).toBe("image/png");
    const report = reportOf(item?.report?.bytes ?? new Uint8Array());
    expect(JSON.stringify(report)).toContain('"evidence_id":"ev-1"');
  });

  test("with a style: its references in order as digests, prefix and forbidden in the prompt", async () => {
    const references = [reference("r-1"), reference("r-2", 4, 4)];
    const { calls, done } = run(
      { name: "猫", prompt: "a cat", style: "st-1" },
      { style: [styleItem], "style.references": references },
    );
    const { output } = await done;
    expect(calls[0]?.params).toMatchObject({
      prompt: styledPrompt(STYLE, "a cat"),
      references: references.map((r) => ({ sha256: sha(r.content) })),
    });
    const report = JSON.stringify(reportOf(output?.items[0]?.report?.bytes ?? new Uint8Array()));
    for (const r of references) expect(report).toContain(r.item_id);
  });

  test("two style items with the same PNG are counted once in both the request and report", async () => {
    const { calls, done } = run(
      { name: "猫", prompt: "a cat", style: "st-1" },
      { style: [styleItem], "style.references": [reference("r-1"), reference("r-2")] },
    );
    const { output } = await done;
    expect(calls[0]?.params).toMatchObject({ references: [{ sha256: sha(reference("r-1").content) }] });
    const report = JSON.stringify(reportOf(output?.items[0]?.report?.bytes ?? new Uint8Array()));
    expect(report).toContain("画风来源 2 件");
    expect(report).toContain("实际送图共 1 张");
    expect(report).toContain("r-1、r-2");
  });

  test("a failed purchase is PIXEL_BUS_NO_CANDIDATE", async () => {
    await expect(
      runJob(
        pixelBusGame,
        "pixel_bus.reference_image_generate",
        { name: "猫", prompt: "a cat" },
        { stubs: { "images.generate": () => ({ failed: "IMAGE_PROVIDER_UNAVAILABLE", retryable: true }) } },
      ),
    ).rejects.toMatchObject({ code: "PIXEL_BUS_NO_CANDIDATE" });
  });
});
