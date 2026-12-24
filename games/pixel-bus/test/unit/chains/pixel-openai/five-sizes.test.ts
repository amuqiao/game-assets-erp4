import { batchParams, productionParams } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import { attributeIssuesOf } from "@erp4/sdk/testing";
import { expect, test } from "vitest";
import { pixelBusGame } from "../../../../module.ts";
import { PAID_CHAINS } from "../../../../src/server/art/chains/pixel-openai/paid-chains.ts";
import { ART_SIZES, layerPalette } from "../../../../src/server/art/sizes.ts";
import { evidence, runOrchestrated } from "../../support/jobs.ts";
import { PIXEL_DESIGN } from "../../support/plans.ts";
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
  test(`${chain.info.key} replays and lands every registered size without provider calls`, async () => {
    const product = pixelBusGame.products.find((p) => p.id === chain.product);
    if (!product) throw Error("Missing product");
    for (const size of ART_SIZES) {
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
                ? encodePng(
                    renderFakeAi(grid, { scale: 10, jitter: 0.15, blur: 1, shift: 6, noise: 4, seed: 5n }).image,
                  )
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
    }
  });
}

test("tiny requests commission a transparent icon or an opaque background and an honest palette", () => {
  const smallest = ART_SIZES[0];
  if (!smallest) throw Error("Missing smallest size");
  for (const chain of PAID_CHAINS) {
    const { drafted, request, ask } = chain.draft.draft({ size: "s17x18", design: PIXEL_DESIGN }, 7);
    expect(request).toBeNull();
    const automatic = chain.draft.draft({ size: "s17x18" }, 7);
    expect(automatic.request?.messages[0]?.content).toContain("17×18");
    expect(automatic.request?.messages[0]?.content).toContain(`at most ${automatic.drafted.colors} colors`);
    expect(drafted.card).toEqual([]);
    expect(ask?.background).toBe(chain.product === "backdrop" ? "opaque" : "transparent");
    expect(ask?.prompt).not.toContain("Fill the picture edge to edge");
    expect(drafted.colors).toBeLessThanOrEqual(
      chain.product === "sprite" ? layerPalette(smallest).spriteMax : smallest.colors.max,
    );
  }
});

test("same seed preserves the entire creative card before independent art direction", () => {
  for (const whole of PAID_CHAINS) {
    const variants = ART_SIZES.map(({ key }) =>
      whole.draft.draft({ size: key, card: { accessory: "a golden crown", prop: null } }, 7),
    );
    for (const { drafted, request } of variants) {
      expect(drafted.card).toEqual(variants[0]?.drafted.card);
      expect(request?.messages[1]?.content).toContain("[REQUIRED] modifier · accessory: a golden crown");
      expect(request?.messages[1]?.content).toContain("[EXCLUDE]");
    }
    expect(new Set(variants.map((v) => v.request?.messages[0]?.content)).size).toBe(ART_SIZES.length);
  }
});

test("whole briefs preserve all card lines while budgeting optional detail by size", () => {
  const whole = PAID_CHAINS.find((chain) => chain.info.key === "art_pixel_openai");
  if (!whole) throw Error("Missing whole craft");
  const card = { subject: "fox", prop: "a red scarf", role: null };
  const tiny = whole.draft.draft({ size: "s17x18", card }, 13);
  const tall = whole.draft.draft({ size: "s38x52", card }, 13);
  expect(tiny.drafted.card).toEqual(tall.drafted.card);
  const brief = tiny.request?.messages[1]?.content;
  expect(brief).toContain("[REQUIRED] modifier · prop: a red scarf");
  expect(brief).toContain("[EXCLUDE]");
  expect(brief).toContain("[RANDOM]");
  expect(brief).toContain("ZERO optional ideas");
  expect(brief?.split("\n").filter((line) => line.startsWith("["))).toEqual(
    tall.request?.messages[1]?.content.split("\n").filter((line) => line.startsWith("[")),
  );
  expect(tall.request?.messages[1]?.content).not.toContain("ZERO optional ideas");
  expect(tall.request?.messages[1]?.content).toContain("[RANDOM]");
});
