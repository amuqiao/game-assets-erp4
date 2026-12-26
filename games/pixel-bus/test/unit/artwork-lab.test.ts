import { mkdtemp, readFile, realpath, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodePng, encodePng } from "@erp4/sdk/png";
import { expect, test } from "vitest";
import { LabManifest, LabPlan, type Plan } from "../../labs/artwork/contracts.ts";
import { runLab } from "../../labs/artwork/run.ts";
import { prepareImport } from "../../labs/artwork/submit.ts";
import { artImport } from "../../src/server/art/chains/import/index.ts";
import { PALETTE } from "../../src/shared/core/palette.ts";
import { runLeaf } from "./support/jobs.ts";

const source = {
  usage: "candidate" as const,
  strategy: "local-skill",
  version: "example-1",
  description: "外部 Skill 的候选",
  role: "whole" as const,
  cost_usd: null,
};
const plan = (samples: Plan["samples"], processors: Plan["processors"] = ["native"]): Plan => ({
  version: 1,
  run_id: "test-run",
  size: "s17x18",
  samples,
  processors,
});
async function prepare(input: unknown) {
  const repository = await mkdtemp(join(tmpdir(), "artwork-lab-"));
  const file = join(repository, "plan.json");
  await writeFile(file, JSON.stringify(input));
  return { repository, file };
}

test("plans reject duplicate ids, unknown processors and unsafe run paths", () => {
  const sample = { kind: "chibi" as const, id: "panda", title: "熊猫", source, seed: 12 };
  expect(LabPlan.safeParse(plan([sample, sample])).success).toBe(false);
  expect(LabPlan.safeParse({ ...plan([sample]), processors: ["shell-command"] }).success).toBe(false);
  expect(LabPlan.safeParse({ ...plan([sample]), run_id: "../outside" }).success).toBe(false);
});

test("offline sources and processors keep failures visible without inventory writes", async () => {
  const p = await prepare(
    plan(
      [
        { kind: "chibi", id: "program", title: "<script>alert(1)</script>", source, seed: 12 },
        { kind: "file", id: "missing", title: "丢失原图", source, file: "missing.png" },
      ],
      ["native", "perfect_pixel"],
    ),
  );
  const { directory, manifest } = await runLab(p.file, { repository: p.repository });
  expect(directory).toBe(join(await realpath(p.repository), "var/scratch/games/pixel-bus/artwork-lab/test-run"));
  expect(manifest.samples[0]?.results[0]).toMatchObject({
    processor: "native",
    file: "program.native.png",
    actual_size: [17, 18],
    evaluation: { admitted: expect.any(Boolean), picture_model: expect.any(String) },
  });
  expect(manifest.samples[0]?.results[1]).toMatchObject({ status: "FAILED", error: expect.stringContaining("未配置") });
  expect(manifest.samples[1]).toMatchObject({ results: [], error: expect.stringContaining("ENOENT") });
  const html = await readFile(join(directory, "index.html"), "utf8");
  expect(html).not.toContain("<script>alert(1)</script>");
  expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  expect(html).toContain("费用未知");
  expect(LabManifest.parse(JSON.parse(await readFile(join(directory, "manifest.json"), "utf8")))).toEqual(manifest);
  await expect(runLab(p.file, { repository: p.repository })).rejects.toMatchObject({ code: "EEXIST" });
});

test("native files are retained and wrong dimensions are rejected without rescaling", async () => {
  const p = await prepare(plan([{ kind: "file", id: "tiny", title: "原格", source, file: "tiny.png" }]));
  const color = PALETTE[0];
  if (!color) throw Error("test needs palette");
  const bytes = encodePng({ width: 1, height: 1, data: new Uint8Array([...color.rgb, 255]) });
  await writeFile(join(p.repository, "tiny.png"), bytes);
  const { manifest, directory } = await runLab(p.file, { repository: p.repository });
  const sample = manifest.samples[0];
  expect(sample?.results[0]).toMatchObject({ status: "REJECTED", actual_size: [1, 1] });
  expect(await readFile(join(directory, "tiny.original.png"))).toEqual(Buffer.from(bytes));
  expect(decodePng(await readFile(join(directory, "tiny.native.png"))).width).toBe(1);
});

test("structured grids share palette validation and READY manifests require technical admission", async () => {
  const p = await prepare(plan([{ kind: "grid", id: "invalid", title: "非法色键", source, file: "grid.json" }]));
  await writeFile(join(p.repository, "grid.json"), JSON.stringify({ width: 1, height: 1, rows: ["?"] }));
  const { manifest } = await runLab(p.file, { repository: p.repository });
  expect(manifest.samples[0]?.error).toContain("调色板键不合法");
  const counterfeit = {
    ...manifest,
    samples: [
      {
        id: "fake",
        title: "假成功",
        source,
        results: [{ processor: "native", version: "1", status: "READY", file: "fake.png" }],
      },
    ],
  };
  expect(LabManifest.safeParse(counterfeit).success).toBe(false);
});

test("a selected result reaches the ordinary import job with its exact grid and provenance, never a review decision", async () => {
  const p = await prepare({
    ...plan([
      {
        kind: "chibi",
        id: "original",
        title: "原画",
        source: { ...source, prompt: "one wing", license: "自制" },
        seed: 1739,
      },
    ]),
    size: "s38x52",
    colors: 16,
  });
  const { directory, manifest } = await runLab(p.file, { repository: p.repository });
  const file = join(directory, "manifest.json");
  const html = await readFile(join(directory, "index.html"), "utf8");
  expect(html).toContain("--sample original --processor native");
  const prepared = await prepareImport(file, "original", "native");
  expect(prepared.params).toMatchObject({ size: "s38x52", title: "原画" });
  expect(prepared.params).not.toHaveProperty("review");
  expect(prepared.key).toEqual((await prepareImport(file, "original", "native")).key);
  const item = (await runLeaf(artImport, prepared.params)).items[0];
  if (!item) throw Error("Missing artwork");
  const png = join(directory, "original.native.png");
  expect(Buffer.from(item.content.bytes)).toEqual(await readFile(png));
  const report = new TextDecoder().decode(item.report?.bytes);
  for (const part of ["one wing", "自制", "local-skill", "test-run"]) expect(report).toContain(part);
  const sample = manifest.samples[0];
  if (!sample) throw Error("Missing sample");
  await writeFile(file, JSON.stringify({ ...manifest, samples: [sample, sample] }));
  await expect(prepareImport(file, "original", "native")).rejects.toThrow("唯一");
  await writeFile(
    file,
    JSON.stringify({ ...manifest, samples: [{ ...sample, source: { ...sample.source, usage: "reference" } }] }),
  );
  await expect(prepareImport(file, "original", "native")).rejects.toThrow("参考图");
  await writeFile(file, JSON.stringify(manifest));
  await expect(prepareImport(file, "original", "erp4")).rejects.toThrow("READY");
  const outside = join(p.repository, "outside.png");
  await writeFile(outside, await readFile(png));
  await unlink(png);
  await symlink(outside, png);
  await expect(prepareImport(file, "original", "native")).rejects.toThrow("越出");
  await unlink(png);
  await writeFile(png, Buffer.of(0));
  await expect(prepareImport(file, "original", "native")).rejects.toThrow("摘要");
});

test("the lab can prepare palette pixels while native import requires exact colors", async () => {
  const p = await prepare({
    ...plan([{ kind: "file", id: "animal", title: "小熊", source, file: "animal.png" }]),
    processors: ["native", "pixel_art"],
  });
  const copy = await prepare(plan([{ kind: "chibi", id: "base", title: "小熊", seed: 12, source }]));
  const original = await runLab(copy.file, { repository: copy.repository });
  const pixels = decodePng(await readFile(join(original.directory, "base.original.png")));
  const at = pixels.data.findIndex((value, i) => i % 4 === 3 && value === 255);
  expect(at).toBeGreaterThan(0);
  pixels.data[at - 1] = (pixels.data[at - 1] as number) ^ 1;
  const input = encodePng(pixels);
  await writeFile(join(p.repository, "animal.png"), input);
  const { directory, manifest } = await runLab(p.file, { repository: p.repository });
  expect(manifest.samples[0]?.results.map((r) => r.status)).toEqual(["REJECTED", "READY"]);
  const params = { size: "s17x18", title: "小熊", source: "测试原图", seed: 0 };
  await expect(runLeaf(artImport, { ...params, image: Buffer.from(input).toString("base64") })).rejects.toMatchObject({
    code: "PIXEL_BUS_ARTWORK_NOT_ADMITTED",
  });
  const grid = await readFile(join(directory, "animal.pixel_art.png"));
  const output = await runLeaf(artImport, { ...params, image: grid.toString("base64") });
  expect(Buffer.from(output.items[0]?.content?.bytes ?? [])).toEqual(grid);
});
