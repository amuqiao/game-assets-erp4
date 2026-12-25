import { batchParams, productionParams } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import { attributeIssuesOf } from "@erp4/sdk/testing";
import { expect, test } from "vitest";
import { pixelBusGame } from "../../../../module.ts";
import { artDirection, promptBudget, RECIPES } from "../../../../src/server/art/chains/pixel-openai/direction.ts";
import { PAID_CHAINS } from "../../../../src/server/art/chains/pixel-openai/paid-chains.ts";
import { ART_SIZES, layerPalette } from "../../../../src/server/art/sizes.ts";
import { drawIngredients } from "../../../../src/server/card/draw.ts";
import { evidence, failed, runOrchestrated, settleOrchestrated } from "../../support/jobs.ts";
import { conceptOk, designOk, PIXEL_CONCEPT, PIXEL_DESIGN } from "../../support/plans.ts";
import { calmBackdropGrid, outlinedSpriteGrid, pixelArtGrid, renderFakeAi } from "./render.ts";

const render = (grid: { width: number; height: number; rows: readonly string[] }) =>
  encodePng(renderFakeAi(grid, { scale: 8, jitter: 0, blur: 0, shift: 0, noise: 0, seed: 7n }).image);

for (const chain of PAID_CHAINS) {
  test(`${chain.info.key} accepts valid palettes for every size before scheduling`, () => {
    if (chain.job.kind !== "PRODUCTION" || chain.batch.kind !== "BATCH") throw Error("Invalid paid chain declaration");
    for (const size of ART_SIZES) {
      const range = layerPalette(size);
      const colors = chain.product === "sprite" ? range.spriteMax : size.colors.max;
      const raw = { size: size.key, colors, seed: 5 };
      expect(productionParams(chain.job, pixelBusGame.products).safeParse(raw).success).toBe(true);
      const batch = batchParams(chain.batch, chain.job, pixelBusGame.products);
      expect(batch.safeParse({ ...raw, n: 2 }).success).toBe(true);
      expect(productionParams(chain.job, pixelBusGame.products).safeParse({ ...raw, colors: colors + 1 }).success).toBe(
        false,
      );
      expect(batch.safeParse({ ...raw, n: 2, colors: colors + 1 }).success).toBe(false);
    }
  });
  test.each(ART_SIZES)(`${chain.info.key} replays and lands $key without provider calls`, async (size) => {
    const product = pixelBusGame.products.find((p) => p.id === chain.product);
    if (!product) throw Error("Missing product");
    const isSprite = chain.product === "sprite";
    const subject = isSprite || (chain.product === "artwork" && size.composition === "SUBJECT");
    const grid = subject
      ? outlinedSpriteGrid(size.width, size.height)
      : chain.product === "backdrop"
        ? calmBackdropGrid(size.width, size.height)
        : pixelArtGrid(size.width, size.height, 31n);
    const { output, submitted } = await runOrchestrated(
      chain.job,
      { size: size.key, seed: 7, evidence: "ev-1" },
      {
        evidence: [
          evidence(
            "ev-1",
            chain.product === "backdrop" && size.width > 17
              ? encodePng(renderFakeAi(grid, { scale: 10, jitter: 0.15, blur: 1, shift: 6, noise: 4, seed: 5n }).image)
              : render(grid),
          ),
        ],
      },
    );
    expect(submitted).toEqual([]);
    const item = output.items[0];
    if (!item) throw Error("Missing output");
    expect(item.attributes.size).toBe(size.key);
    expect(attributeIssuesOf(product, item.attributes)).toEqual([]);
    expect(product.validate_content?.(item.content.bytes, item.attributes)).toEqual([]);
    if (subject) expect(item.attributes.beads ?? item.attributes.coverage).toBeDefined();
  });
}

test("tiny requests commission a transparent icon or an opaque background and an honest palette", () => {
  const smallest = ART_SIZES[0];
  if (!smallest) throw Error("Missing smallest size");
  for (const chain of PAID_CHAINS) {
    const { drafted, request, ask } = chain.draft.draft({ size: "s17x18", design: PIXEL_DESIGN }, 7);
    expect(request).toBeNull();
    const automatic = chain.draft.draft({ size: "s17x18" }, 7);
    expect(automatic.request?.output).toMatchObject({ name: "creative_card" });
    expect(automatic.request?.messages[0]?.content).not.toContain("17×18");
    expect(drafted.ingredients).toBeNull();
    expect(ask?.background).toBe(chain.product === "backdrop" ? "opaque" : "transparent");
    expect(ask?.prompt).not.toContain("Fill the picture edge to edge");
    expect(drafted.colors).toBeLessThanOrEqual(
      chain.product === "sprite" ? layerPalette(smallest).spriteMax : smallest.colors.max,
    );
  }
});

test("one concept is independent of size while each illustration gets its own art direction", async () => {
  const whole = PAID_CHAINS.find((chain) => chain.info.key === "art_pixel_openai");
  if (!whole) throw Error("Missing whole craft");
  const directions: unknown[] = [];
  const concepts: unknown[] = [];
  for (const size of ART_SIZES) {
    const run = await settleOrchestrated(
      whole.job,
      { seed: 7, size: size.key, brief: { subject: "fox" } },
      { children: { concept: conceptOk(), design: designOk(), image: failed("PROVIDER_ERROR") } },
    );
    expect(run.error).toMatchObject({ code: "PIXEL_BUS_NO_CANDIDATE" });
    concepts.push(run.submitted.find((call) => call.callKey === "concept")?.params);
    const direction = run.submitted.find((call) => call.callKey === "design")?.params;
    expect(JSON.stringify(direction)).toContain(size.title);
    directions.push(direction);
  }
  for (const concept of concepts) expect(concept).toEqual(concepts[0]);
  expect(new Set(directions.map((r) => JSON.stringify(r))).size).toBe(ART_SIZES.length);
});

test("size budgets simplify optional ideas without changing explicit constraints or the story", () => {
  const ingredients = drawIngredients(13, {
    subject: "fox",
    required: ["a red scarf"],
    excluded: ["hat"],
  });
  const card = { ingredients, concept: { ...PIXEL_CONCEPT, props: "a red scarf" }, model: "test" };
  const tiny = ART_SIZES.find((s) => s.key === "s17x18");
  const tall = ART_SIZES.find((s) => s.key === "s38x52");
  if (!tiny || !tall) throw Error("Missing size");
  const requests = [tiny, tall].map((size) => artDirection(size, "whole", card, size.colors.max));
  for (const request of requests) {
    const message = request.messages.find((m) => m.role === "user")?.content ?? "";
    expect(message).toContain('"REQUIRED":["fox","a red scarf"]');
    expect(message).toContain('"EXCLUDE":["hat"]');
    expect(message).toContain(PIXEL_CONCEPT.concept);
  }
  expect(requests[0]?.messages[1]?.content).toContain("ZERO optional ideas");
  expect(requests[1]?.messages[1]?.content).not.toContain("ZERO optional ideas");
});

test("the full-height poster brief reaches both models and stays out of the other sizes and layers", () => {
  const ingredients = drawIngredients(8, { subject: "fox" });
  const card = { ingredients, concept: PIXEL_CONCEPT, model: "test" };
  for (const size of ART_SIZES) {
    for (const chain of PAID_CHAINS) {
      const craft = chain.product === "artwork" ? "whole" : chain.product === "sprite" ? "sprite" : "backdrop";
      const direction = artDirection(size, craft, card, size.colors.max);
      const { ask } = chain.draft.draft({ size: size.key, design: PIXEL_DESIGN }, 8);
      const poster = size.key === "s38x52" && craft === "whole";
      expect(direction.messages[0]?.content.includes(RECIPES.s38x52.poster.design)).toBe(poster);
      expect(ask?.prompt.includes(RECIPES.s38x52.poster.render)).toBe(poster);
    }
  }
});

test("poster planning gets the story without the optional prop inventory and keeps explicit constraints", () => {
  const tiny = ART_SIZES.find((s) => s.key === "s17x18");
  const tall = ART_SIZES.find((s) => s.key === "s38x52");
  if (!tiny || !tall) throw Error("Missing size");
  const ingredients = drawIngredients(8, { subject: "fox", required: ["large pear"], excluded: ["flag"] });
  const concept = { ...PIXEL_CONCEPT, props: "auxiliary teapot", action: "spare action" };
  const card = { ingredients, concept, model: "test" };
  const request = (size: (typeof ART_SIZES)[number], craft: "whole" | "sprite") =>
    artDirection(size, craft, card, size.colors.max).messages[1]?.content;
  const poster = request(tall, "whole");
  for (const term of [concept.concept, concept.action, "large pear", "flag"]) expect(poster).toContain(term);
  for (const term of [concept.props]) {
    expect(poster).not.toContain(term);
    expect(request(tall, "sprite")).toContain(term);
    expect(request(tiny, "whole")).toContain(term);
  }
});

test("a poster uses its own tested palette cap unless production supplies one", () => {
  const size = ART_SIZES.find((s) => s.key === "s38x52");
  if (!size) throw Error("Missing size");
  for (const seed of [0, 5, 6, 7, 42]) {
    expect(promptBudget("whole", size, seed)).toBe(RECIPES.s38x52.poster.colors);
    for (const limit of [size.colors.min, size.colors.max])
      expect(promptBudget("whole", size, seed, limit)).toBe(limit);
  }
});

test("whole prompts distinguish target cells from the image canvas without prescribing another icon size", () => {
  const whole = PAID_CHAINS.find((chain) => chain.info.key === "art_pixel_openai");
  if (!whole) throw Error("Missing whole craft");
  for (const size of ART_SIZES) {
    const { ask } = whole.draft.draft({ size: size.key, design: PIXEL_DESIGN }, 7);
    expect(ask?.prompt).toContain(`Final artwork grid: ${size.width} columns by ${size.height} rows`);
    expect(ask?.prompt).toContain(`Source image canvas: ${size.canvas.replace("x", " by ")}`);
    expect(ask?.prompt).not.toMatch(/16 by 16 tile|#[0-9a-f]{6}/i);
  }
});

test("whole art direction preserves the designed scale and visual relationships instead of forcing a portrait", () => {
  const size = ART_SIZES.find((s) => s.key === "s38x52");
  const whole = PAID_CHAINS.find((chain) => chain.info.key === "art_pixel_openai");
  if (!size || !whole) throw Error("Missing whole craft or size");
  const design = {
    ...PIXEL_DESIGN,
    subject: "A small white rabbit at bottom right looks toward a large moon at upper left.",
    background: "Quiet violet sky behind the face, one curved green hill.",
  };
  const { ask } = whole.draft.draft({ size: size.key, design }, 7);
  expect(ask?.prompt).toContain(design.subject);
  expect(ask?.prompt).toContain("Preserve the supplied placement, relative scale and negative space");
  expect(ask?.prompt).toContain("dark outline in a related hue");
  expect(ask?.prompt).not.toMatch(/MASSIVE|two thirds|three depths|Center the complete subject/);
  const ingredients = drawIngredients(8, { subject: "rabbit" });
  const request = artDirection(size, "whole", { ingredients, concept: PIXEL_CONCEPT, model: "test" }, 16);
  expect(request.messages[0]?.content).toContain("Add a prop only when the story requires it");
  expect(request.messages[0]?.content).not.toMatch(/close-up round head|one readable interaction with a large prop/);
});
