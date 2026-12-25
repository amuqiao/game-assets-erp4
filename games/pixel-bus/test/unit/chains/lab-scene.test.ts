import { readFileSync } from "node:fs";
import { reportProblems } from "@erp4/sdk";
import { createFakeContext } from "@erp4/sdk/testing";
import { expect, test } from "vitest";
import { readArtworkPng } from "../../../src/server/art/artwork-file.ts";
import { labScene, SCENE_EXAMPLE } from "../../../src/server/art/chains/lab/scene.ts";
import { PALETTE } from "../../../src/shared/core/palette.ts";

const { job } = labScene;
const sample = () => job.params.parse({ name: "分层场景", ...SCENE_EXAMPLE });

async function execute(input: unknown) {
  const p = job.params.parse(input);
  if (job.kind !== "PRODUCTION" || job.execution !== "LEAF") throw Error("expected leaf production");
  return job.execute(createFakeContext({ params: p }), p);
}

test("scene composition preserves foreground cells and emits the shared evaluation report", async () => {
  const p = sample();
  const output = await execute(p);
  const item = output.items[0];
  if (!item?.report) throw Error("missing artwork report");
  const read = readArtworkPng(item.content.bytes);
  if ("problems" in read) throw Error(read.problems.join(","));
  const sprite = p.sprite_rows.split("\n");
  for (let y = 0; y < 52; y++)
    for (let x = 0; x < 38; x++) {
      const cell = sprite[y]?.[x];
      if (cell !== ".") expect(read.grid.rows[y]?.[x]).toBe(cell);
    }
  expect(read.grid.rows.some((r) => r.includes("."))).toBe(false);
  expect(item.attributes).toMatchObject({ chain: "art_lab_scene", size: "s38x52", title: p.name });
  expect(reportProblems(item.report.bytes)).toEqual([]);
  const again = await execute(p);
  expect(again.items[0]?.content.bytes).toEqual(item.content.bytes);
});

test("scene rejects invalid masks, foreign fields and unsupported dimensions", () => {
  const p = sample();
  for (const change of [
    { size: "s17x18" },
    { sprite_rows: p.sprite_rows.slice(1) },
    { sprite_rows: p.sprite_rows.replace(".", "Z") },
    { sprite_rows: p.sprite_rows.replace(".", "\\") },
    { creative_card: "unused" },
  ])
    expect(job.params.safeParse({ ...p, ...change }).success).toBe(false);
});

test("scene rejects malformed or unbounded drawing without partial production", async () => {
  const p = sample();
  for (const commands of [
    "not-json",
    JSON.stringify({ background: "G", shapes: [{ kind: "RECT", color: "w", x1: 0, y1: 0, x2: 38, y2: 2 }] }),
  ]) {
    await expect(execute({ ...p, background_commands: commands })).rejects.toMatchObject({
      code: "PIXEL_BUS_SCENE_INVALID",
    });
  }
});

test("scene rejects empty characters and exhausted background budgets without changing the character", async () => {
  const p = sample();
  for (const sprite_rows of [
    Array.from({ length: 52 }, () => ".".repeat(38)).join("\n"),
    [
      PALETTE.slice(0, 24)
        .map((c) => c.key)
        .join("") + ".".repeat(14),
      ...p.sprite_rows.split("\n").slice(1),
    ].join("\n"),
  ])
    await expect(execute({ ...p, sprite_rows })).rejects.toMatchObject({ code: "PIXEL_BUS_ARTWORK_NOT_ADMITTED" });
});

const presets = JSON.parse(
  readFileSync(new URL("../../../labs/artwork/subjects/E1.json", import.meta.url), "utf8"),
) as { cases: { subject: string; params: unknown }[] };
test.each(presets.cases)("scene preset $subject can be replayed without providers", async ({ params }) => {
  const output = await execute(params);
  expect(output.items).toHaveLength(1);
});
