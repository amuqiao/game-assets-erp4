import { reportEvidenceIds, reportProblems } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import { createFakeContext } from "@erp4/sdk/testing";
import { expect, test } from "vitest";
import { readArtworkPng } from "../../../src/server/art/artwork-file.ts";
import { labConvert } from "../../../src/server/art/chains/lab/convert.ts";
import { artLabMatrix } from "../../../src/server/art/chains/lab/matrix.ts";
import { renderFakeAi } from "./pixel-openai/render.ts";

const { job } = labConvert;
const rows = artLabMatrix.params.parse(artLabMatrix.examples?.[0]?.params).rows.split("\n");
const original = encodePng(
  renderFakeAi(
    { width: 38, height: 52, rows },
    {
      scale: 4,
      jitter: 0,
      blur: 0,
      shift: 0,
      noise: 0,
      seed: 9n,
    },
  ).image,
);
const params = () => job.params.parse({ name: "固定网格原图实验", evidence: "ev-source", colors: 19 });

function execute(content: Uint8Array = original) {
  if (job.kind !== "PRODUCTION" || job.execution !== "LEAF") throw Error("Expected leaf experiment");
  const p = params();
  return job.execute(
    createFakeContext({ params: p, evidence: [{ id: "ev-source", content, media_type: "image/png" }] }),
    p,
  );
}

test("fixed-grid conversion preserves an enlarged cell drawing and retains original evidence", async () => {
  const output = await execute();
  const item = output.items[0];
  if (!item?.report) throw Error("Missing artwork and report");
  const parsed = readArtworkPng(item.content.bytes);
  if ("problems" in parsed) throw Error(parsed.problems.join(","));
  expect(parsed.grid).toEqual({ width: 38, height: 52, rows });
  expect(item.attributes).toMatchObject({ title: params().name, chain: labConvert.info.key, size: "s38x52" });
  expect(item.reference_only).not.toBe(true);
  expect(item.attributes).not.toHaveProperty("card");
  expect(reportProblems(item.report.bytes)).toEqual([]);
  expect(reportEvidenceIds(JSON.parse(new TextDecoder().decode(item.report.bytes)))).toEqual(["ev-source"]);
  expect((await execute()).items[0]?.content.bytes).toEqual(item.content.bytes);
});

test("conversion requires a source and rejects unsupported sizes, colors and creative inputs", () => {
  for (const change of [
    { evidence: undefined },
    { original: "ref-1" },
    { size: "s17x18" },
    { colors: 1 },
    { colors: 100 },
    { creative_card: "unused" },
  ])
    expect(job.params.safeParse({ ...params(), ...change }).success).toBe(false);
});

test("invalid PNG and technical rejection stay visible while missing evidence keeps its platform failure", async () => {
  await expect(execute(new Uint8Array([1, 2]))).rejects.toThrow("PIXEL_BUS_ARTWORK_NOT_ADMITTED");
  const plain = encodePng({ width: 38, height: 52, data: new Uint8Array(38 * 52 * 4).fill(255) });
  await expect(execute(plain)).rejects.toThrow("PIXEL_BUS_ARTWORK_NOT_ADMITTED");
  const p = params();
  if (job.kind !== "PRODUCTION" || job.execution !== "LEAF") throw Error("Expected leaf experiment");
  await expect(job.execute(createFakeContext({ params: p }), p)).rejects.toThrow("EVIDENCE_EXPIRED");
});

test("an explicitly bound reference can be converted without an image purchase or evidence", async () => {
  if (job.kind !== "PRODUCTION" || job.execution !== "LEAF") throw Error("Expected leaf");
  const p = job.params.parse({ name: "自有原画", original: "ref-1" });
  const result = await job.execute(
    createFakeContext({
      params: p,
      inputs: {
        original: [
          {
            item_id: "ref-1",
            product: "reference_image",
            attributes: { name: p.name },
            content: original,
            media_type: "image/png",
          },
        ],
      },
    }),
    p,
  );
  const item = result.items[0];
  if (!item?.report) throw Error("Expected report");
  expect(reportProblems(item.report.bytes)).toEqual([]);
  expect(reportEvidenceIds(JSON.parse(new TextDecoder().decode(item.report.bytes)))).toEqual([]);
});
