// 指定参考（ERP4 ADR-0042 §6，M11 阶段 2a++）：生成类 Job 多带 1–2 件指定参考，排在画风参考之前交给生图，提示词说明
// 前几张是照着派生的主体，报告记派生关系；分层的皮肤图不能作参考；各角色合计至多 2 件。
import { createHash } from "node:crypto";
import { ReportDocumentSchema } from "@erp4/sdk";
import { blankImage, encodePng } from "@erp4/sdk/png";
import { runJob, type TestInputItem } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { pixelBusGame } from "../../module.ts";
import { layoutFor } from "../../src/server/skin/index.ts";
import { encodeStyle, STYLE_MEDIA_TYPE } from "../../src/server/style/index.ts";
import { specifiedPrompt } from "../../src/server/style/specified.ts";
import { gridSheet } from "./support/grid-sheet.ts";

/** Distinct content per item (the harness derives each item's digest from its content). */
const item = (
  item_id: string,
  product: string,
  attributes: TestInputItem["attributes"],
  side: number,
): TestInputItem => ({
  item_id,
  product,
  attributes: { production_usage: "production", ...attributes },
  content: encodePng(blankImage(side, side)),
  media_type: "image/png",
});
const STYLE: TestInputItem = {
  item_id: "st-1",
  product: "style",
  attributes: { production_usage: "production", name: "玩具", label: "v1", reference_count: 1 },
  content: encodeStyle({ description: "", forbidden: "", prompt_prefix: "flat toy style" }),
  media_type: STYLE_MEDIA_TYPE,
};
const STYLE_REF = item("sr-1", "reference_image", { name: "画风参考" }, 4);
const WHOLE_CAR = item("car-1", "reference_image", { name: "整车" }, 5);
const LAYERED = item("skin-1", "skin_image", { target_slot: "car", layers: ["shade", "detail", "highlight"] }, 6);
const digest = (input: TestInputItem) => createHash("sha256").update(input.content).digest("hex");

const params = {
  target_slot: "study.body",
  prompt: "the car body without doors",
  style: "st-1",
  frame_width: 64,
  frame_height: 64,
};
const calls: { prompt: string; references?: { sha256: string }[] }[] = [];
const run = (extra: Record<string, unknown>, inputs: Record<string, TestInputItem[]>) => {
  const layout = layoutFor({ ...params, frames: 1 });
  return runJob(
    pixelBusGame,
    "pixel_bus.skin_image_generate",
    { ...params, ...extra },
    {
      inputs: { style: [STYLE], "style.references": [STYLE_REF], ...inputs },
      stubs: {
        "images.generate": (call) => {
          calls.push(call.params as (typeof calls)[number]);
          return {
            result: { evidence_id: "ev-1", model: "fake-flat" },
            evidence: [
              {
                id: "ev-1",
                media_type: "image/png",
                content: gridSheet(layout.canvas.width, layout.canvas.height, 1, 1),
              },
            ],
          };
        },
      },
    },
  );
};

describe("specified references", () => {
  test("go first in the references, are explained in the prompt and listed in the report", async () => {
    calls.length = 0;
    const { output } = await run({ derived_from_reference: ["car-1"] }, { derived_from_reference: [WHOLE_CAR] });
    expect(calls[0]?.references?.map((r) => r.sha256)).toEqual([digest(WHOLE_CAR), digest(STYLE_REF)]);
    expect(calls[0]?.prompt).toContain(specifiedPrompt(1));
    const report = JSON.stringify(
      ReportDocumentSchema.parse(JSON.parse(new TextDecoder().decode(output?.items[0]?.report?.bytes))),
    );
    expect(report).toContain("指定参考（派生自）");
    expect(report).toContain("car-1");
  });

  test("without them the prompt says nothing about deriving", async () => {
    calls.length = 0;
    await run({}, {});
    expect(calls[0]?.prompt).not.toContain("derive from");
    expect(calls[0]?.references?.map((r) => r.sha256)).toEqual([digest(STYLE_REF)]);
  });

  test("a layered skin image is refused before buying; more than two in all are refused", async () => {
    calls.length = 0;
    await expect(run({ derived_from_skin: ["skin-1"] }, { derived_from_skin: [LAYERED] })).rejects.toMatchObject({
      code: "PIXEL_BUS_REFERENCE_UNUSABLE",
    });
    expect(calls).toEqual([]);
    await expect(run({ derived_from_reference: ["a", "b"], derived_from_skin: ["c"] }, {})).rejects.toThrow(
      /至多 2 件/,
    );
  });
});
