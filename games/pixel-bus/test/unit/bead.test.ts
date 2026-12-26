import { attachPngTrace, readPngTrace, sourcePng } from "@erp4/sdk/png/trace";
import { runProduction } from "@erp4/sdk/testing";
import { expect, test } from "vitest";
import { pixelBusGame } from "../../module.ts";
import { artBeadImport } from "../../src/server/art/chains/import/bead.ts";
import { sourceArtwork } from "../../src/server/products/source-artwork.ts";
import { beadExample } from "./support/bead.ts";

const { type, params, inputs } = beadExample();
const src = inputs.painting[0];
if (!src) throw Error("Missing source");
const schema = artBeadImport.params;
test("source copies are reversible, verified and cannot be nested", async () => {
  const source = await sourcePng(src.content, src.item_id);
  expect(readPngTrace(source).content).toEqual(src.content);
  expect(sourceArtwork.validate_content?.(source, {})).toHaveLength(1);
  await expect(sourcePng(src.content, src.item_id, "0".repeat(64))).rejects.toThrow(/摘要/);
  expect(() => attachPngTrace(source, {})).toThrow(/重复/);
  for (const bytes of [src.content, source])
    expect(schema.safeParse({ image: Buffer.from(bytes).toString("base64") }).success).toBe(false);
});
test("source binding precedes execution and preserves the exact supplied file", async () => {
  const parsed = schema.parse(params);
  expect(parsed).toMatchObject({ painting: src.item_id, size: "s17x18" });
  expect(schema.parse(parsed)).toEqual(parsed);
  const { output } = await runProduction(pixelBusGame, type, params, { inputs });
  expect(output.items).toHaveLength(1);
  expect(Buffer.from(output.items[0]?.content.bytes ?? []).toString("base64")).toBe(params.image);
});
test("reject malformed metadata, inconsistent crop, overwritten source or size", () => {
  for (const bad of [
    { image: "AAA=" },
    { ...params, size: "s38x52" },
    { ...params, painting: crypto.randomUUID() },
    ...[{ sha256: "0".repeat(64) }, { selection: { x: 1, y: 0, width: 17, height: 18 } }, { format: "unknown" }].map(
      (data) => beadExample(data).params,
    ),
  ])
    expect(schema.safeParse(bad).success).toBe(false);
});
test("the registered source bytes and frame bounds are authoritative", async () => {
  for (const bad of [
    { source: { id: src.item_id, sha256: "0".repeat(64) } },
    { frame: { x: 1, y: 0, width: 17, height: 18 } },
  ])
    await expect(runProduction(pixelBusGame, type, beadExample(bad).params, { inputs })).rejects.toThrow(/来源画作/);
});
