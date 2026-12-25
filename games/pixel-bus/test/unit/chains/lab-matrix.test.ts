import { reportProblems } from "@erp4/sdk";
import { createFakeContext } from "@erp4/sdk/testing";
import { expect, test } from "vitest";
import { readArtworkPng } from "../../../src/server/art/artwork-file.ts";
import { artLabMatrix } from "../../../src/server/art/chains/lab/matrix.ts";
import { PALETTE } from "../../../src/shared/core/palette.ts";

const sample = () => artLabMatrix.params.parse(artLabMatrix.examples?.[0]?.params);

test("matrix experiment preserves every cell and emits the shared evaluation report", async () => {
  const params = sample();
  if (artLabMatrix.kind !== "PRODUCTION" || artLabMatrix.execution !== "LEAF") throw Error("expected leaf experiment");
  const output = await artLabMatrix.execute(createFakeContext({ params }), params);
  const item = output.items[0];
  if (!item) throw Error("missing artwork");
  const decoded = readArtworkPng(item.content.bytes);
  if ("problems" in decoded) throw Error(decoded.problems.join(","));
  expect(decoded.grid.rows.join("\n")).toEqual(params.rows);
  expect(item.attributes).toMatchObject({ title: params.name, size: "s38x52", chain: "art_lab_matrix" });
  expect(reportProblems(item.report?.bytes ?? new Uint8Array())).toEqual([]);
});

test("matrix input rejects wrong dimensions, unsupported colors and transparent cells", () => {
  const params = sample();
  const lines = params.rows.split("\n");
  expect(artLabMatrix.params.safeParse({ ...params, rows: lines.join("\r\n") }).success).toBe(true);
  for (const change of [
    { size: "s17x18" },
    { rows: lines.slice(1).join("\n") },
    { rows: params.rows.slice(1) },
    ...[".", " ", "Z", "0"].map((cell) => ({ rows: [cell.repeat(38), ...lines.slice(1)].join("\n") })),
    { creative_card: "unused" },
  ])
    expect(artLabMatrix.params.safeParse({ ...params, ...change }).success).toBe(false);
});

test("technical rejection stays visible and excess colors are never merged to pass", async () => {
  const sampleParams = sample();
  const allKeys = PALETTE.map((c) => c.key).join("");
  const tooMany = {
    ...sampleParams,
    rows: [allKeys.slice(0, 38), ...sampleParams.rows.split("\n").slice(1)].join("\n"),
  };
  const tooFew = { ...sampleParams, rows: Array.from({ length: 52 }, () => allKeys[0]?.repeat(38)).join("\n") };
  if (artLabMatrix.kind !== "PRODUCTION" || artLabMatrix.execution !== "LEAF") throw Error("expected leaf experiment");
  for (const input of [tooMany, tooFew]) {
    const params = artLabMatrix.params.parse(input);
    await expect(artLabMatrix.execute(createFakeContext({ params }), params)).rejects.toThrow(
      "PIXEL_BUS_ARTWORK_NOT_ADMITTED",
    );
  }
});
