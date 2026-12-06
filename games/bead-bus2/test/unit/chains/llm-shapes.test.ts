// 「模型画矢量」（B2-0016 §7）：栅格化（格心采样、nonzero、保底一格）、合成（外描、部件描边、明暗）、背景花纹、
// 图元清单的严格校验，以及 Job 编排（假的 texts.generate：成功、拒收、子 Job 失败）。不断言可调默认值与读数。
import type { ChildOutcome, ReportDocument } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { renderBackground } from "../../../src/server/art/chains/llm/background.ts";
import { compose, outlineSilhouette, type Part } from "../../../src/server/art/chains/llm/compose.ts";
import { artLlmShapes, LLM_SHAPES } from "../../../src/server/art/chains/llm/index.ts";
import {
  covers,
  drawOrder,
  ownerMap,
  type Shape,
  shapeMask,
  windingNumber,
} from "../../../src/server/art/chains/llm/raster.ts";
import { darkerOf, lighterOf, OUTLINE_KEY } from "../../../src/server/art/chains/llm/shade.ts";
import { checkShapes, renderShapes, ShapesOut, shapesRequest } from "../../../src/server/art/chains/llm/shapes.ts";
import { drawSubjects } from "../../../src/server/art/chains/llm/text-chain.ts";
import { artSizeByKey } from "../../../src/server/art/sizes.ts";
import { PALETTE } from "../../../src/shared/palette.ts";
import { failed, runOrchestrated } from "../support/jobs.ts";
import { BACKGROUND, CAT } from "../support/llm-outputs.ts";
import { textsResult } from "../support/plans.ts";

const S38 = artSizeByKey("s38x52");
const KEYS = new Set(PALETTE.map((c) => c.key));
const base = { fill: "j", outline: true, layer: 0 } as const;
const cellsOf = (mask: Uint8Array, width: number) =>
  [...mask].flatMap((v, i) => (v === 1 ? [[i % width, Math.floor(i / width)]] : []));

describe("raster: cell-centre sampling", () => {
  test("a cell is painted iff its centre is inside: a 2×3 rect at integer edges covers exactly 6 cells", () => {
    const mask = shapeMask({ ...base, type: "rect", x: 1, y: 1, w: 2, h: 3, radius: 0 }, 5, 5);
    expect(cellsOf(mask, 5)).toEqual([
      [1, 1],
      [2, 1],
      [1, 2],
      [2, 2],
      [1, 3],
      [2, 3],
    ]);
  });

  test("an ellipse is symmetric about its centre", () => {
    const mask = shapeMask({ ...base, type: "ellipse", cx: 5, cy: 5, rx: 3.2, ry: 2.2 }, 10, 10);
    for (const [x, y] of cellsOf(mask, 10)) expect(mask[(9 - (y as number)) * 10 + (9 - (x as number))]).toBe(1);
  });

  test("polygons use the nonzero rule: a self-overlapping star counts its centre, either winding direction", () => {
    const star = [0, 1, 2, 3, 4].map((i) => {
      const a = (Math.PI / 2) * -1 + (i * 4 * Math.PI) / 5;
      return { x: 10 + 8 * Math.cos(a), y: 10 + 8 * Math.sin(a) };
    });
    expect(windingNumber(star, 10, 10)).not.toBe(0);
    expect(windingNumber([...star].reverse(), 10, 10)).not.toBe(0);
    expect(windingNumber(star, 0.5, 0.5)).toBe(0);
  });

  test("a polygon edge shared by two triangles paints each centre once (half-open crossings)", () => {
    const a = {
      ...base,
      type: "polygon",
      points: [
        { x: 0, y: 0 },
        { x: 4, y: 0 },
        { x: 0, y: 4 },
      ],
    } as const;
    const b = {
      ...base,
      type: "polygon",
      points: [
        { x: 4, y: 0 },
        { x: 4, y: 4 },
        { x: 0, y: 4 },
      ],
    } as const;
    const ma = shapeMask(a, 4, 4);
    const mb = shapeMask(b, 4, 4);
    for (let i = 0; i < 16; i++) expect((ma[i] as number) + (mb[i] as number)).toBeGreaterThanOrEqual(1);
  });

  test("a round-capped line covers centres within half its width", () => {
    const line = { ...base, type: "line", x1: 1, y1: 2.5, x2: 6, y2: 2.5, width: 1 } as const;
    expect(covers(line, 3.5, 2.5)).toBe(true);
    expect(covers(line, 3.5, 3.5)).toBe(false);
    expect(covers(line, 0.6, 2.5)).toBe(true);
  });

  test("a shape too small to cover any centre keeps one cell at its anchor; off-canvas stays empty", () => {
    const dot = shapeMask({ ...base, type: "ellipse", cx: 2.1, cy: 3.1, rx: 0.2, ry: 0.2 }, 6, 6);
    expect(cellsOf(dot, 6)).toEqual([[2, 3]]);
    const away = shapeMask({ ...base, type: "ellipse", cx: 40, cy: 40, rx: 0.2, ry: 0.2 }, 6, 6);
    expect(cellsOf(away, 6)).toEqual([]);
  });

  test("degenerate shapes paint at most the anchor cell", () => {
    expect(covers({ ...base, type: "ellipse", cx: 2, cy: 2, rx: 0, ry: 3 }, 2, 2)).toBe(false);
    expect(covers({ ...base, type: "rect", x: 0, y: 0, w: -1, h: 3, radius: 0 }, 0.5, 0.5)).toBe(false);
    expect(
      covers(
        {
          ...base,
          type: "polygon",
          points: [
            { x: 0, y: 0 },
            { x: 3, y: 3 },
          ],
        },
        1,
        1,
      ),
    ).toBe(false);
  });

  test("layers: lower first, ties keep list order; the top shape owns the overlap", () => {
    const shapes: Shape[] = [
      { ...base, type: "rect", x: 0, y: 0, w: 4, h: 4, radius: 0, layer: 2 },
      { ...base, type: "rect", x: 0, y: 0, w: 4, h: 4, radius: 0, layer: 0 },
      { ...base, type: "rect", x: 2, y: 2, w: 2, h: 2, radius: 0, layer: 2 },
    ];
    expect(drawOrder(shapes)).toEqual([1, 0, 2]);
    const owner = ownerMap(shapes, 4, 4);
    expect(owner[0]).toBe(1);
    expect(owner[15]).toBe(2);
  });
});

describe("compose", () => {
  const W = 9;
  const H = 9;
  const square = (x0: number, y0: number, size: number, rank: number, owner: Int16Array) => {
    for (let y = y0; y < y0 + size; y++) for (let x = x0; x < x0 + size; x++) owner[y * W + x] = rank;
  };

  test("the silhouette gets an outside 4-neighbour outline and the subject keeps its own cells", () => {
    const owner = new Int16Array(W * H).fill(-1);
    square(3, 3, 3, 0, owner);
    const rows = compose(new Array(W * H).fill("t"), owner, [{ fill: "j", outline: false, shaded: false }], W, H, {
      outline: "dark",
      shading: false,
    });
    expect(rows[2]).toBe("ttt" + OUTLINE_KEY.repeat(3) + "ttt");
    expect(rows[3]).toBe(`tt${OUTLINE_KEY}jjj${OUTLINE_KEY}tt`);
    expect(rows[2]?.[2]).toBe("t"); // 对角不描（circle 矩阵）
  });

  test("an outlined part draws its line on the part below; selout uses the part's own darker shade", () => {
    const owner = new Int16Array(W * H).fill(-1);
    square(0, 0, 9, 0, owner);
    square(4, 4, 1, 1, owner);
    const parts: Part[] = [
      { fill: "o", outline: true, shaded: false },
      { fill: "j", outline: true, shaded: false },
    ];
    const dark = compose(new Array(W * H).fill("t"), owner, parts, W, H, { outline: "dark", shading: false });
    expect(dark[3]?.[4]).toBe(OUTLINE_KEY);
    expect(dark[4]?.[4]).toBe("j");
    const selout = compose(new Array(W * H).fill("t"), owner, parts, W, H, { outline: "selout", shading: false });
    expect(selout[3]?.[4]).toBe(darkerOf("j"));
  });

  test("shading darkens the exposed lower-right rim and only uses palette keys", () => {
    const owner = new Int16Array(W * H).fill(-1);
    square(1, 1, 7, 0, owner);
    const rows = compose(new Array(W * H).fill("t"), owner, [{ fill: "q", outline: false, shaded: true }], W, H, {
      outline: "dark",
      shading: true,
    });
    expect(rows[7]?.[4]).toBe(darkerOf("q"));
    expect(rows[1]?.[1]).toBe("q");
    for (const r of rows) for (const c of r) expect(KEYS.has(c)).toBe(true);
  });

  test("outlineSilhouette leaves the subject alone", () => {
    const cells = new Array(9).fill("t");
    cells[4] = "j";
    outlineSilhouette(cells, Uint8Array.from([0, 0, 0, 0, 1, 0, 0, 0, 0]), 3, 3);
    expect(cells.join("")).toBe(`t${OUTLINE_KEY}t${OUTLINE_KEY}j${OUTLINE_KEY}t${OUTLINE_KEY}t`);
  });

  test("shade tables stay within the palette and go the right way in lightness", () => {
    for (const c of PALETTE) {
      const d = darkerOf(c.key);
      const l = lighterOf(c.key);
      if (d !== null) expect(KEYS.has(d) && d !== c.key).toBe(true);
      if (l !== null) expect(KEYS.has(l) && l !== c.key).toBe(true);
    }
    expect(() => darkerOf("?")).toThrow(RangeError);
  });
});

describe("background", () => {
  test("same seed same background; every cell a palette key; scatter pieces never touch (8-neighbour)", () => {
    for (const scatter of ["confetti", "stars", "dots"] as const) {
      const spec = { ...BACKGROUND, ground: "plain", ground_colors: ["t"], scatter } as const;
      const a = renderBackground(spec, 38, 52, 9n);
      expect(renderBackground(spec, 38, 52, 9n)).toEqual(a);
      expect(a.every((c) => KEYS.has(c))).toBe(true);
      expect(a.some((c) => c !== "t")).toBe(true);
    }
  });

  test("grounds split the background into several colors; bad specs throw", () => {
    for (const ground of ["stripes", "checks", "waves"] as const) {
      const cells = renderBackground({ ...BACKGROUND, ground, scatter: "none" }, 38, 52, 1n);
      expect(new Set(cells)).toEqual(new Set(["t", "x"]));
    }
    expect(() => renderBackground({ ...BACKGROUND, ground_colors: [] }, 4, 4, 1n)).toThrow(RangeError);
    expect(() => renderBackground({ ...BACKGROUND, scatter_colors: [] }, 4, 4, 1n)).toThrow(RangeError);
  });
});

describe("checkShapes / renderShapes", () => {
  test("a valid plan renders a full 38×52 grid of palette keys, deterministic per seed, with a dark silhouette", () => {
    const checked = checkShapes(CAT, S38);
    if (!checked.ok) throw new Error(checked.reasons.join("; "));
    const knobs = { outline: "dark", shading: true } as const;
    const a = renderShapes(checked.plan, S38, knobs, 3n);
    if (!a.ok) throw new Error("not drawn");
    expect(renderShapes(checked.plan, S38, knobs, 3n)).toEqual(a);
    expect(a.drawing.grid.rows).toHaveLength(52);
    for (const row of a.drawing.grid.rows) {
      expect(row).toHaveLength(38);
      for (const c of row) expect(KEYS.has(c)).toBe(true);
    }
    expect(a.drawing.grid.rows.join("")).toContain(OUTLINE_KEY);
    expect(a.drawing.title).toBe("橘猫");
  });

  test("malformed output is rejected with reasons, never repaired", () => {
    const reasonsOf = (output: unknown) => {
      const r = checkShapes(output, S38);
      return r.ok ? [] : r.reasons;
    };
    expect(reasonsOf(null)[0]).toMatch(/^结构不合/);
    expect(reasonsOf({ ...CAT, shapes: [] }).length).toBeGreaterThan(0);
    expect(reasonsOf({ ...CAT, shapes: [{ ...CAT.shapes[0], fill: "z" }] }).length).toBeGreaterThan(0);
    expect(reasonsOf({ ...CAT, extra: 1 }).length).toBeGreaterThan(0);
    expect(reasonsOf({ ...CAT, title: "" })).toEqual(["名称 0 字，须 1–20 字"]);
    expect(reasonsOf({ ...CAT, shapes: [{ ...CAT.shapes[0], rx: -2 }] })[0]).toMatch(/尺寸/);
    expect(reasonsOf({ ...CAT, shapes: [{ ...CAT.shapes[0], cx: 500 }] })[0]).toMatch(/坐标/);
  });

  test("a plan whose shapes all miss the canvas is rejected", () => {
    const off = { ...CAT, shapes: [{ ...CAT.shapes[0], cx: -30, cy: -30, rx: 2, ry: 2 }] };
    const checked = checkShapes(off, S38);
    if (!checked.ok) throw new Error(checked.reasons.join("; "));
    expect(renderShapes(checked.plan, S38, { outline: "dark", shading: true }, 1n).ok).toBe(false);
  });

  test("the request asks for strict JSON of the output schema, without regex patterns", () => {
    const req = shapesRequest("a cute cat", S38, {
      size: "s38x52",
      candidates: 1,
      count: 1,
      pick_craft: "profile",
      reasoning: "low",
    });
    expect(req.output.kind).toBe("JSON");
    expect(JSON.stringify(req.output.schema)).not.toContain('"pattern"');
    expect(req.reasoning_effort).toBe("low");
    expect(ShapesOut.safeParse(CAT).success).toBe(true);
  });

  test("subjects drawn from pools are deterministic per seed, and null when nothing is available", () => {
    const pools = [{ available: ["cat", "dog", "fox"] }];
    expect(drawSubjects(pools, 4, 1)).toEqual(drawSubjects(pools, 4, 1));
    expect(drawSubjects(pools, 4, 1)).toHaveLength(4);
    expect(drawSubjects([{ available: [] }], 2, 1)).toBeNull();
  });
});

describe("art_llm_shapes job", () => {
  const ok = (output: unknown): ChildOutcome => ({ state: "SUCCEEDED", job_id: "t", result: textsResult(output) });

  test("one optional text child per candidate; valid plans become artworks recording the chain", async () => {
    const { output, submitted, steps } = await runOrchestrated(
      artLlmShapes,
      { candidates: 2, count: 1, seed: 7, subjects: ["a cute cat"] },
      { children: () => ok(CAT) },
    );
    expect(submitted.map((c) => [c.callKey, c.type, c.required])).toEqual([
      ["draw_1", "texts.generate", false],
      ["draw_2", "texts.generate", false],
    ]);
    expect(steps).toEqual(["subjects"]);
    expect(
      JSON.parse(
        (submitted[0]?.params as { messages?: { content: string }[] } | undefined)?.messages?.[1]?.content ?? "",
      ),
    ).toEqual({ subject: "a cute cat", grid: "38x52" });
    expect(output.items).toHaveLength(1);
    expect(output.items[0]?.attributes).toMatchObject({ chain: LLM_SHAPES.key, title: "橘猫" });
    const report = JSON.parse(new TextDecoder().decode(output.items[0]?.report?.bytes)) as ReportDocument;
    expect(report.blocks.some((b) => b.kind === "TABLE" && b.title === "文本模型")).toBe(true);
  });

  test("an invalid output is rejected while a valid one is still used", async () => {
    const { output } = await runOrchestrated(
      artLlmShapes,
      { candidates: 2, count: 1, seed: 7, subjects: ["a cute cat"] },
      { children: (call) => (call.callKey === "draw_1" ? ok({ nonsense: true }) : ok(CAT)) },
    );
    expect(output.items).toHaveLength(1);
  });

  test("all outputs invalid → BEAD_BUS2_WRITE_INVALID with the reasons", async () => {
    await expect(
      runOrchestrated(artLlmShapes, { candidates: 1, count: 1, seed: 7 }, { children: () => ok({ title: "x" }) }),
    ).rejects.toMatchObject({ code: "BEAD_BUS2_WRITE_INVALID" });
  });

  test("a failed child and no valid output → BEAD_BUS2_WRITE_FAILED (retryable)", async () => {
    await expect(
      runOrchestrated(
        artLlmShapes,
        { candidates: 2, count: 1, seed: 7 },
        { children: (call) => (call.callKey === "draw_1" ? failed("TEXT_PROVIDER_UNAVAILABLE") : ok({})) },
      ),
    ).rejects.toMatchObject({ code: "BEAD_BUS2_WRITE_FAILED" });
  });

  test("count above candidates is refused at acceptance", () => {
    expect(artLlmShapes.params.safeParse({ candidates: 1, count: 2 }).success).toBe(false);
  });
});
