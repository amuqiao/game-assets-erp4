// theme.record, art.generate and art.select (ADR-0019, ADR-0030): two optional image children, evidence read, the best
// admitted candidate kept; the free re-selection from evidence.
import type { ChildOutcome } from "@erp4/sdk";
import { expect, test } from "vitest";
import { artwork, generateArt, recordTheme, selectArt, theme } from "../../module.ts";
import { validateArtworkContent, validateThemeContent } from "../../src/server/index.ts";
import { attributeProblems } from "./support/attributes.ts";
import { bandsImage, evidence, runLeaf, runOrchestrated, themeInput } from "./support/fixtures.ts";

const succeeded = (key: string): ChildOutcome => ({
  state: "SUCCEEDED",
  job_id: `job-${key}`,
  result: { evidence_id: `ev-${key}` },
});
const failed: ChildOutcome = { state: "FAILED", job_id: "job-x", code: "IMAGE_REJECTED", retryable: true };

const options = (outcomes: Record<string, ChildOutcome>, evidences: ReturnType<typeof evidence>[]) => ({
  inputs: { theme: [themeInput("小猫", "a cat")] },
  evidence: evidences,
  children: outcomes,
});

test("theme.record writes the theme: attributes and JSON content agree", async () => {
  const output = await runLeaf(recordTheme, { theme: "小猫", theme_en: "a cat" });
  const [item] = output.items;
  expect(item?.attributes).toEqual({ theme: "小猫", theme_en: "a cat" });
  expect(item?.content.media_type).toBe("application/json");
  expect(attributeProblems(theme, item?.attributes ?? {})).toEqual([]);
  expect(validateThemeContent(item?.content.bytes ?? new Uint8Array(), item?.attributes ?? {})).toEqual([]);
  expect(validateThemeContent(item?.content.bytes ?? new Uint8Array(), { theme: "x", theme_en: "a cat" })).toEqual([
    "theme 与属性不一致",
  ]);
  expect(validateThemeContent(new TextEncoder().encode("[]"), {})).toEqual(["内容不是对象"]);
  expect(validateThemeContent(new TextEncoder().encode("{"), {})).toEqual(["内容不是有效的 JSON"]);
  expect(
    validateThemeContent(new TextEncoder().encode('{"theme":"a","theme_en":"b","x":1}'), { theme: "a", theme_en: "b" }),
  ).toEqual(["未知字段 x"]);
});

test("art.generate buys two candidates as optional image children and keeps the better admitted one", async () => {
  const { output, submitted, steps } = await runOrchestrated(
    generateArt,
    { side: 12 },
    options({ candidate_1: succeeded("1"), candidate_2: succeeded("2") }, [
      evidence("ev-1", bandsImage(96, 2)),
      evidence("ev-2", bandsImage(96, 5)),
    ]),
  );
  expect(submitted.map((c) => [c.callKey, c.type, c.required])).toEqual([
    ["candidate_1", "images.generate", false],
    ["candidate_2", "images.generate", false],
  ]);
  expect(submitted[0]?.params).toEqual({
    prompt: expect.stringContaining("a cat"),
    size: "1024x1024",
    quality: "low",
  });
  expect(steps).toEqual(["assess"]);
  const [item] = output.items;
  expect(output.items).toHaveLength(1);
  expect(item?.attributes).toMatchObject({ title: "小猫", width: 12, height: 12, colors: 5 });
  expect(attributeProblems(artwork, item?.attributes ?? {})).toEqual([]);
  expect(validateArtworkContent(item?.content.bytes ?? new Uint8Array(), item?.attributes ?? {})).toEqual([]);
  expect(item?.content.media_type).toBe("image/png");
});

test("art.generate is deterministic: the same evidence gives the same bytes", async () => {
  const run = () =>
    runOrchestrated(
      generateArt,
      { side: 10 },
      options({ candidate_1: succeeded("1"), candidate_2: succeeded("2") }, [
        evidence("ev-1", bandsImage(96, 3)),
        evidence("ev-2", bandsImage(96, 4)),
      ]),
    );
  const [a, b] = [await run(), await run()];
  expect([...(a.output.items[0]?.content.bytes ?? [])]).toEqual([...(b.output.items[0]?.content.bytes ?? [])]);
});

test("an optional child that fails does not stop the parent: the other candidate is used", async () => {
  const { output } = await runOrchestrated(
    generateArt,
    { side: 12 },
    options({ candidate_1: failed, candidate_2: succeeded("2") }, [evidence("ev-2", bandsImage(96, 3))]),
  );
  expect(output.items[0]?.attributes.colors).toBe(3);
});

test("no candidate at all ends the Job with BEAD_BUS_NO_CANDIDATE", async () => {
  await expect(
    runOrchestrated(generateArt, { side: 12 }, options({ candidate_1: failed, candidate_2: failed }, [])),
  ).rejects.toMatchObject({
    code: "BEAD_BUS_NO_CANDIDATE",
  });
});

test("candidates that are all rejected end the Job with every reason", async () => {
  await expect(
    runOrchestrated(
      generateArt,
      { side: 12 },
      options({ candidate_1: succeeded("1"), candidate_2: succeeded("2") }, [
        evidence("ev-1", bandsImage(96, 1)),
        evidence("ev-2", Uint8Array.of(1, 2, 3)),
      ]),
    ),
  ).rejects.toMatchObject({
    code: "BEAD_BUS_CANDIDATES_NOT_ADMITTED",
    detail: expect.stringMatching(/ev-1：只有 1 种颜色.*\| ev-2：图片无法读取（PNG_/),
  });
});

test("a child that succeeded without an evidence id is a platform breach, not a quiet skip", async () => {
  await expect(
    runOrchestrated(
      generateArt,
      { side: 12 },
      options({ candidate_1: { state: "SUCCEEDED", job_id: "j", result: {} }, candidate_2: failed }, []),
    ),
  ).rejects.toThrow("returned no evidence_id");
});

test("art.generate is declared as paid orchestration over images.generate only", () => {
  expect(generateArt).toMatchObject({
    execution: "ORCHESTRATED",
    paid: true,
    child_types: ["images.generate"],
    max_items: 1,
  });
  expect(selectArt.paid).toBeUndefined();
  expect(generateArt.params.safeParse({ theme: "t", side: 5 }).success).toBe(false);
  expect(generateArt.params.safeParse({ theme: "t", side: 25 }).success).toBe(false);
  expect(generateArt.params.parse({ theme: "t" })).toEqual({ theme: "t", side: 12 });
});

test("art.select picks from existing evidence for free, with no image child", async () => {
  const output = await runLeaf(
    selectArt,
    { evidence: ["ev-1", "ev-2"], side: 12 },
    {
      inputs: { theme: [themeInput()] },
      evidence: [evidence("ev-1", bandsImage(96, 4)), evidence("ev-2", bandsImage(96, 3))],
    },
  );
  expect(output.items[0]?.attributes).toMatchObject({ title: "小猫", colors: 4 });
});

test("art.select with expired evidence ends with EVIDENCE_EXPIRED; with rejected evidence, NOT_ADMITTED", async () => {
  await expect(
    runLeaf(selectArt, { evidence: ["gone"], side: 12 }, { inputs: { theme: [themeInput()] } }),
  ).rejects.toMatchObject({
    code: "EVIDENCE_EXPIRED",
  });
  await expect(
    runLeaf(
      selectArt,
      { evidence: ["ev-1"], side: 12 },
      {
        inputs: { theme: [themeInput()] },
        evidence: [evidence("ev-1", bandsImage(96, 1))],
      },
    ),
  ).rejects.toMatchObject({ code: "BEAD_BUS_CANDIDATES_NOT_ADMITTED" });
  expect(selectArt.params.safeParse({ theme: "t", evidence: [] }).success).toBe(false);
  expect(selectArt.params.safeParse({ theme: "t", evidence: ["a", "b", "c"] }).success).toBe(false);
});
