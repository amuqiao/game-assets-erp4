// 使用正式生产产件作为输入，验证创意卡的重复消费、来源绑定和画幅解耦。
import { ReportDocumentSchema } from "@erp4/sdk";
import { runJob, runProduction, type TestInputItem } from "@erp4/sdk/testing";
import { expect, test } from "vitest";
import { pixelBusGame } from "../../../../module.ts";
import { PAID_CHAINS } from "../../../../src/server/art/chains/pixel-openai/paid-chains.ts";
import { ART_SIZES } from "../../../../src/server/art/sizes.ts";
import { creativeCardAttributes, decodeCreativeCard } from "../../../../src/server/products/creative-card.ts";
import { failed, settleOrchestrated } from "../../support/jobs.ts";
import { BACKDROP_DESIGN, designOk, PIXEL_CONCEPT, PIXEL_DESIGN, textsResult } from "../../support/plans.ts";

async function productionCard(): Promise<TestInputItem> {
  const { output } = await runProduction(
    pixelBusGame,
    "pixel_bus.creative_card_make",
    { seed: 29, brief: { strategy: "free", subject: "fox" } },
    { stubs: { "texts.generate": () => ({ result: textsResult(PIXEL_CONCEPT) }) } },
  );
  const item = output.items[0];
  if (!item) throw Error("Creative card must be produced");
  expect(
    item.report && ReportDocumentSchema.safeParse(JSON.parse(new TextDecoder().decode(item.report.bytes))).success,
  ).toBe(true);
  return {
    item_id: "11111111-1111-4111-8111-111111111111",
    product: "creative_card",
    media_type: item.content.media_type,
    content: item.content.bytes,
    attributes: creativeCardAttributes(item.content.bytes),
  };
}

test("a produced creative card is reused across all illustration sizes without another concept purchase", async () => {
  const card = await productionCard();
  for (const chain of PAID_CHAINS) {
    const requests: unknown[] = [];
    for (const size of ART_SIZES) {
      const { error, submitted } = await settleOrchestrated(
        chain.job,
        { size: size.key, seed: 81, creative_card: card.item_id },
        {
          inputs: { creative_card: [card] },
          children: {
            design: designOk(chain.product === "backdrop" ? BACKDROP_DESIGN : PIXEL_DESIGN),
            image: failed("PROVIDER_ERROR"),
          },
        },
      );
      expect(error).toMatchObject({ code: "PIXEL_BUS_NO_CANDIDATE" });
      expect(submitted.map((call) => call.callKey)).toEqual(["design", "image"]);
      const request = submitted[0]?.params;
      requests.push(request);
      const messages = request?.messages as { content: string }[];
      expect(messages.map((m) => m.content).join("\n")).toContain(PIXEL_CONCEPT.concept);
    }
    expect(new Set(requests.map((request) => JSON.stringify(request))).size).toBe(ART_SIZES.length);
  }
});

test("split production consumes a bound card once and shares one design with both layers", async () => {
  const card = await productionCard();
  const produced = (item_id: string) => ({ result: { items: [{ item_id }] } });
  const run = await runJob(
    pixelBusGame,
    "pixel_bus.art_split_openai",
    { seed: 81, creative_card: card.item_id, size: "s38x52" },
    {
      inputs: { creative_card: [card] },
      stubs: {
        "texts.generate": () => ({ result: textsResult(PIXEL_DESIGN) }),
        "pixel_bus.sprite_openai": () => produced("sprite-1"),
        "pixel_bus.backdrop_openai": () => produced("backdrop-1"),
        "pixel_bus.art_compose": () => produced("artwork-1"),
      },
    },
  );
  expect(run.submitted.map((call) => call.callKey)).toEqual(["design", "sprite", "backdrop", "compose"]);
  for (const layer of run.submitted.filter((call) => ["sprite", "backdrop"].includes(call.callKey))) {
    expect(layer.params.design).toEqual(PIXEL_DESIGN);
    expect(layer.params).not.toHaveProperty("brief");
    expect(layer.params.creative_card).toBe(card.item_id);
    const job = PAID_CHAINS.find((c) => c.job.type === layer.type)?.job;
    if (!job || job.kind !== "PRODUCTION") throw Error("Missing layer production");
    expect(job.inputs).toContain("creative_card");
    const child = await settleOrchestrated(job, layer.params, {
      inputs: { creative_card: [card] },
      children: { image: failed("PROVIDER_ERROR") },
    });
    expect(child.submitted.map((call) => call.callKey)).toEqual(["image"]);
  }
  expect(run.result).toMatchObject({ creative: { card: decodeCreativeCard(card.content) } });
});

test("an unbound creative card cannot trigger a text or image purchase", async () => {
  for (const chain of PAID_CHAINS) {
    const { submitted, error } = await settleOrchestrated(chain.job, {
      creative_card: "11111111-1111-4111-8111-111111111111",
      size: "s38x52",
    });
    expect(error).toBeDefined();
    expect(submitted).toEqual([]);
  }
});
