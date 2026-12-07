// 「模型直写网格」（B2-0016 §7）：网格的严格校验（行数、列数、字符、空主体，不补不修）、Scale2x 放大、同色块部件、
// 画成铺满的网格，以及 Job 编排（假的 texts.generate：成功、拒收、子 Job 失败）。不断言可调默认值与读数。
import type { ChildOutcome } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import {
  artLlmGrid,
  drawGrid,
  gridRequest,
  LLM_GRID,
  parseSubjectGrid,
  scale2x,
  subjectParts,
  writtenSize,
} from "../../../src/server/art/chains/llm/grid.ts";
import { OUTLINE_KEY } from "../../../src/server/art/chains/llm/shade.ts";
import { artSizeByKey } from "../../../src/server/art/sizes.ts";
import { PALETTE } from "../../../src/shared/palette.ts";
import { failed, runOrchestrated } from "../support/jobs.ts";
import { BLOB, OUT } from "../support/llm-outputs.ts";
import { textsResult } from "../support/plans.ts";

const S38 = artSizeByKey("s38x52");
const KEYS = new Set(PALETTE.map((c) => c.key));
describe("parseSubjectGrid: strict, never repaired", () => {
  test("a grid of the right shape and keys passes as is", () => {
    expect(parseSubjectGrid(BLOB, 19, 26)).toEqual({ ok: true, rows: BLOB });
  });

  test("wrong row count, wrong row width and foreign characters are each named with 1-based positions", () => {
    const bad = [...BLOB.slice(0, 25)];
    bad[2] = `${bad[2]}n`;
    bad[3] = `Z${(bad[3] as string).slice(1)}`;
    const r = parseSubjectGrid(bad, 19, 26);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reasons).toContain("行数 25，应为 26");
    expect(r.reasons).toContain("第 3 行 20 列，应为 19");
    expect(r.reasons).toContain("第 4 行第 1 列「Z」不是调色板键");
  });

  test("spaces and empty subjects are rejected; long lists are capped with a total", () => {
    expect(parseSubjectGrid(["n n"], 3, 1).ok).toBe(false);
    expect(parseSubjectGrid(["...", "..."], 3, 2)).toEqual({ ok: false, reasons: ["没有主体：全是背景 ."] });
    const r = parseSubjectGrid(
      Array.from({ length: 26 }, () => "?".repeat(19)),
      19,
      26,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reasons.at(-1)).toMatch(/^另有 \d+ 处$/);
  });

  test("boundary: a 1×1 grid with one subject cell passes", () => {
    expect(parseSubjectGrid(["j"], 1, 1).ok).toBe(true);
  });
});

describe("scale2x", () => {
  test("doubles both sides; flat areas stay flat; a lone pixel becomes a 2×2 block", () => {
    expect(scale2x(["aaa", "aja", "aaa"])).toEqual(["aaaaaa", "aaaaaa", "aajjaa", "aajjaa", "aaaaaa", "aaaaaa"]);
  });

  test("a diagonal edge gets one-cell steps instead of two-cell steps", () => {
    expect(scale2x(["j.", "jj"])).toEqual(["jj..", "jjj.", "jjjj", "jjjj"]);
  });
});

describe("subjectParts", () => {
  test("each same-color 4-connected block is a part, bigger blocks drawn first, background -1", () => {
    const { owner, parts } = subjectParts(["jjj", "jaj", "j.j"], 3, 3);
    expect(parts.map((p) => p.fill)).toEqual(["j", "a"]);
    expect([...owner]).toEqual([0, 0, 0, 0, 1, 0, 0, -1, 0]);
  });
});

describe("drawGrid", () => {
  test("half resolution: 19×26 → a full 38×52 grid of palette keys, deterministic, dark silhouette", () => {
    const knobs = { resolution: "half", shading: true } as const;
    const a = drawGrid(OUT, S38, knobs, 5n);
    if (!a.ok) throw new Error(a.reasons.join("; "));
    expect(drawGrid(OUT, S38, knobs, 5n)).toEqual(a);
    expect(a.drawing.grid.rows).toHaveLength(52);
    for (const row of a.drawing.grid.rows) {
      expect(row).toHaveLength(38);
      for (const c of row) expect(KEYS.has(c)).toBe(true);
    }
    expect(a.drawing.grid.rows.join("")).toContain(OUTLINE_KEY);
  });

  test("full resolution expects the target size; a half-size grid is then rejected", () => {
    expect(drawGrid(OUT, S38, { resolution: "full", shading: true }, 5n).ok).toBe(false);
    expect(writtenSize(S38, "full")).toEqual({ width: 38, height: 52 });
    expect(writtenSize(S38, "half")).toEqual({ width: 19, height: 26 });
  });

  test("structure errors and bad titles are reasons", () => {
    const r = drawGrid({ ...OUT, title: "" }, S38, { resolution: "half", shading: false }, 5n);
    expect(r).toEqual({ ok: false, reasons: ["名称 0 字，须 1–20 字"] });
    expect(drawGrid({ rows: BLOB }, S38, { resolution: "half", shading: false }, 5n).ok).toBe(false);
  });

  test("the request states the written size and asks for JSON without regex patterns", () => {
    const req = gridRequest("a cute cat", S38, {
      size: "s38x52",
      candidates: 1,
      count: 1,
      pick_craft: "profile",
      reasoning: "medium",
      resolution: "half",
    });
    expect(JSON.parse(req.messages[1]?.content ?? "")).toEqual({ subject: "a cute cat", grid: "19x26" });
    expect(JSON.stringify(req.output.schema)).not.toContain('"pattern"');
  });
});

describe("art_llm_grid job", () => {
  const ok = (output: unknown): ChildOutcome => ({ state: "SUCCEEDED", job_id: "t", result: textsResult(output) });

  test("valid grids become artworks recording the chain", async () => {
    const { output, submitted } = await runOrchestrated(
      artLlmGrid,
      { candidates: 2, count: 1, seed: 3, subjects: ["a round blob"] },
      { children: () => ok(OUT) },
    );
    expect(submitted.map((c) => [c.callKey, c.type])).toEqual([
      ["draw_1", "texts.generate"],
      ["draw_2", "texts.generate"],
    ]);
    expect(output.items[0]?.attributes).toMatchObject({ chain: LLM_GRID.key, title: "圆团" });
  });

  test("a grid one row short is rejected; with no valid candidate → BEAD_BUS2_WRITE_INVALID", async () => {
    await expect(
      runOrchestrated(
        artLlmGrid,
        { candidates: 1, count: 1, seed: 3 },
        { children: () => ok({ ...OUT, rows: BLOB.slice(1) }) },
      ),
    ).rejects.toMatchObject({ code: "BEAD_BUS2_WRITE_INVALID" });
  });

  test("all children failed → BEAD_BUS2_WRITE_FAILED", async () => {
    await expect(
      runOrchestrated(artLlmGrid, { candidates: 2, count: 1, seed: 3 }, { children: () => failed("JOB_TIMEOUT") }),
    ).rejects.toMatchObject({ code: "BEAD_BUS2_WRITE_FAILED" });
  });
});
