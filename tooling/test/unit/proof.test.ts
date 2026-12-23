// 验收证明的合成、摘要与保留（ADR-0037 §5、§6）：喂伪造的步骤记录与 reporter 汇总，不真跑 vitest。
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { SOFT_BUDGET_MS } from "../../test-layers.ts";
import type { LayerReport } from "../../verify/layer-report.ts";
import {
  buildProof,
  formatSummary,
  layoutCounts,
  type ProofInput,
  proofFileName,
  pruneOld,
  type StepRecord,
} from "../../verify/proof.ts";

const TREE = "a".repeat(40);
const step = (name: string, status: StepRecord["status"], extra: Partial<StepRecord> = {}): StepRecord => ({
  name,
  command: `pnpm ${name}`,
  status,
  exit_code: status === "not-run" ? null : status === "passed" ? 0 : 1,
  duration_ms: status === "not-run" ? null : 100,
  ...extra,
});
const counts = (tests: number) => ({ files: 1, tests, passed: tests, failed: 0, skipped: 0, duration_ms: tests * 10 });

const input = (over: Partial<ProofInput> = {}): ProofInput => ({
  kind: "full",
  workerLimit: "50%",
  tree: TREE,
  treeChanged: false,
  interrupted: false,
  startedAt: new Date("2026-12-03T00:00:00.000Z"),
  finishedAt: new Date("2026-12-03T00:01:30.000Z"),
  log: "var/verify-full-x.log",
  steps: [step("lint", "passed"), step("vitest-fast", "passed")],
  layers: ["unit", "integration"],
  expectLayout: true,
  reports: [],
  layout: null,
  ...over,
});

describe("buildProof", () => {
  test("a layer whose step never ran is recorded as missing, as is the layout", () => {
    const fast: LayerReport = { layers: { unit: counts(3) }, cases: [], files: [] };
    const proof = buildProof(
      input({ reports: [fast], steps: [step("vitest-fast", "passed"), step("vitest-heavy", "not-run")] }),
    );
    expect(proof.layers).toEqual({ unit: counts(3), integration: "missing" });
    expect(proof.layout).toBe("missing");
    expect(proof.verdict).toBe("failed");
  });

  test("passed only when every step passed, the tree is unchanged and the run was not interrupted", () => {
    expect(buildProof(input()).verdict).toBe("passed");
    expect(buildProof(input({ steps: [step("lint", "passed"), step("deps", "failed")] })).verdict).toBe("failed");
    const changed = buildProof(input({ treeChanged: true }));
    expect(changed.verdict).toBe("failed");
    expect(changed.tree_changed).toBe(true);
    expect(buildProof(input({ interrupted: true })).verdict).toBe("failed");
  });

  test("keeps the tree, times and log, and omits the layout block when none is expected", () => {
    const proof = buildProof(input({ kind: "perf", expectLayout: false, layers: ["perf"] }));
    expect(proof).toMatchObject({
      tree: TREE,
      started_at: "2026-12-03T00:00:00.000Z",
      duration_ms: 90_000,
      log: "var/verify-full-x.log",
    });
    expect("layout" in proof).toBe(false);
  });

  test("keeps the worker limit and all file timings across layers, with the ten slowest cases", () => {
    const cases = Array.from({ length: 15 }, (_, i) => ({
      layer: "unit",
      file: `f${i}`,
      name: `t${i}`,
      duration_ms: i * 10,
    }));
    const files = Array.from({ length: 12 }, (_, i) => ({ layer: "unit", file: `f${i}`, duration_ms: i }));
    const heavy = [{ layer: "integration", file: "db", duration_ms: 9000 }];
    const proof = buildProof(
      input({
        workerLimit: 3,
        reports: [
          { layers: {}, cases, files },
          { layers: {}, cases: [], files: heavy },
        ],
      }),
    );
    expect(proof.worker_limit).toBe(3);
    expect(proof.slowest_tests.map((c) => c.name)).toEqual([
      "t14",
      "t13",
      "t12",
      "t11",
      "t10",
      "t9",
      "t8",
      "t7",
      "t6",
      "t5",
    ]);
    expect(proof.file_timings).toEqual([...heavy, ...files.reverse()]);
  });

  test("lists only the cases over their layer's soft budget; the budget is exceeded, not met", () => {
    const unit = SOFT_BUDGET_MS.unit as number;
    const cases = [
      { layer: "unit", file: "a", name: "at the budget", duration_ms: unit },
      { layer: "unit", file: "a", name: "over", duration_ms: unit + 1 },
      { layer: "integration", file: "b", name: "fine for integration", duration_ms: unit * 5 },
      { layer: "perf", file: "c", name: "perf has no soft budget", duration_ms: 1e6 },
    ];
    const proof = buildProof(input({ reports: [{ layers: {}, cases, files: [] }] }));
    expect(proof.over_soft_budget).toEqual([
      { layer: "unit", file: "a", name: "over", duration_ms: unit + 1, budget_ms: unit },
    ]);
  });
});

describe("layoutCounts", () => {
  test("reads Playwright's json stats", () => {
    expect(layoutCounts({ stats: { expected: 9, unexpected: 1, flaky: 0, skipped: 1, duration: 4321.6 } })).toEqual({
      tests: 11,
      failed: 1,
      duration_ms: 4322,
    });
  });

  test("a report without stats is refused rather than read as zeros", () => {
    expect(() => layoutCounts({})).toThrow(/stats\.expected/);
    expect(() => layoutCounts(null)).toThrow(/stats\.expected/);
  });
});

describe("formatSummary", () => {
  test("shows the verdict, the tree, missing layers and the paths", () => {
    const text = formatSummary(
      buildProof(input({ steps: [step("lint", "failed"), step("vitest-fast", "not-run")] })),
      "var/verify/p.json",
    );
    expect(text).toContain("verify:full failed");
    expect(text).toContain(TREE);
    expect(text).toContain("not-run");
    expect(text).toContain("integration  missing");
    expect(text).toContain("var/verify/p.json");
  });
});

describe("pruneOld", () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  });

  const write = (kind: "full" | "perf", time: string, root: string) => {
    const log = join(root, `verify-${kind}-${time}.log`);
    writeFileSync(log, "log");
    writeFileSync(join(root, "verify", proofFileName(kind, TREE, time)), JSON.stringify({ log }));
    return log;
  };

  test("keeps the latest N of each kind as log and proof pairs and removes older pairs together", () => {
    dir = mkdtempSync(join(tmpdir(), "erp4-prune-"));
    mkdirSync(join(dir, "verify"));
    const logs = ["01", "02", "03", "04"].map((n) => write("full", `2026-12-0${n[1]}T00-00-00.000Z`, dir as string));
    const perfLog = write("perf", "2026-11-01T00-00-00.000Z", dir);
    pruneOld(join(dir, "verify"), 2);
    expect(logs.map((log) => existsSync(log))).toEqual([false, false, true, true]);
    expect(readdirSync(join(dir, "verify")).filter((name) => name.startsWith("full-"))).toHaveLength(2);
    expect(existsSync(perfLog)).toBe(true);
  });

  test("a missing proof directory is not an error", () => {
    expect(pruneOld(join(tmpdir(), "erp4-no-such-dir"), 20)).toEqual([]);
  });
});
