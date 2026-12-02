// reporter 汇总（ADR-0037 §5）：喂伪造的 TestModule 形状，不真跑 vitest。
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { type CaseShape, type LayerReport, type ModuleShape, summarize } from "../../verify/layer-report.ts";
import LayerReporter from "../../verify/vitest-reporter.ts";

const testCase = (name: string, state: "passed" | "failed" | "skipped" | "pending", duration?: number): CaseShape => ({
  fullName: name,
  result: () => ({ state }),
  diagnostic: () => (duration === undefined ? undefined : { duration }),
});

const module = (layer: string, file: string, cases: CaseShape[], overhead = 0, duration = 0): ModuleShape => ({
  project: { name: layer },
  relativeModuleId: file,
  diagnostic: () => ({
    environmentSetupDuration: overhead,
    prepareDuration: overhead,
    collectDuration: overhead,
    setupDuration: overhead,
    duration,
  }),
  children: { allTests: () => cases },
});

describe("summarize", () => {
  const report = summarize([
    module(
      "unit",
      "a/test/unit/x.test.ts",
      [testCase("x > ok", "passed", 10), testCase("x > bad", "failed", 30.04)],
      5,
      40,
    ),
    module("unit", "a/test/unit/y.test.ts", [testCase("y > skip", "skipped"), testCase("y > cut", "pending")], 1, 0),
    module("web", "apps/web/test/z.test.tsx", [testCase("z", "passed", 7)], 0, 7),
  ]);

  test("counts files, cases and outcomes per layer (project name)", () => {
    expect(report.layers.unit).toEqual({ files: 2, tests: 4, passed: 1, failed: 1, skipped: 1, duration_ms: 40 });
    expect(report.layers.web).toEqual({ files: 1, tests: 1, passed: 1, failed: 0, skipped: 0, duration_ms: 7 });
  });

  test("a file's time includes environment, prepare, collect and setup, not only its cases", () => {
    expect(report.files).toContainEqual({ layer: "unit", file: "a/test/unit/x.test.ts", duration_ms: 60 });
    expect(report.files).toContainEqual({ layer: "unit", file: "a/test/unit/y.test.ts", duration_ms: 4 });
  });

  test("every case keeps its layer, file and full name; a case without diagnostics counts as 0 ms", () => {
    expect(report.cases).toContainEqual({
      layer: "unit",
      file: "a/test/unit/x.test.ts",
      name: "x > bad",
      duration_ms: 30,
    });
    expect(report.cases).toContainEqual({
      layer: "unit",
      file: "a/test/unit/y.test.ts",
      name: "y > skip",
      duration_ms: 0,
    });
  });

  test("no modules gives an empty report", () => {
    expect(summarize([])).toEqual({ layers: {}, cases: [], files: [] });
  });
});

describe("LayerReporter", () => {
  let dir: string | undefined;
  afterEach(() => {
    delete process.env.ERP4_LAYER_REPORT;
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  });

  test("refuses to start without the report path", () => {
    delete process.env.ERP4_LAYER_REPORT;
    expect(() => new LayerReporter()).toThrow(/ERP4_LAYER_REPORT/);
  });

  test("writes the summary of the finished run to the named file", () => {
    dir = mkdtempSync(join(tmpdir(), "erp4-reporter-"));
    const file = join(dir, "r.json");
    process.env.ERP4_LAYER_REPORT = file;
    new LayerReporter().onTestRunEnd([
      module("http", "m/test/http/a.test.ts", [testCase("a", "passed", 2)], 0, 2),
    ] as never);
    const written = JSON.parse(readFileSync(file, "utf8")) as LayerReport;
    expect(written.layers.http?.tests).toBe(1);
    expect(written.files).toHaveLength(1);
  });
});
