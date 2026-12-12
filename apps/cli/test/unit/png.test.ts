// `erp4 png`（ADR-0038 §3）：每个子命令在临时目录里对合成 PNG 跑一遍，查文件与输出；错误的退出码与英文消息。
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { blankImage, decodePng, encodePng, type RgbaImage } from "@erp4/sdk/png";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { run } from "../../src/main.ts";
import { PNG_COMMANDS } from "../../src/png/commands.ts";
import { io } from "./io.ts";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "erp4-png-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** w × h 透明图上画实心矩形 [x, y, w, h, rgba]。 */
function picture(w: number, h: number, boxes: [number, number, number, number, readonly number[]][]): RgbaImage {
  const image = blankImage(w, h);
  for (const [bx, by, bw, bh, rgba] of boxes)
    for (let y = by; y < by + bh; y++) for (let x = bx; x < bx + bw; x++) image.data.set(rgba, (y * w + x) * 4);
  return image;
}

async function put(name: string, image: RgbaImage): Promise<string> {
  const path = join(dir, name);
  await writeFile(path, encodePng(image));
  return path;
}

const get = async (name: string) => decodePng(await readFile(join(dir, name)));
const MAGENTA = [255, 0, 255, 255];
const BLUE = [40, 90, 220, 255];

async function erp4(...argv: string[]) {
  const t = io();
  const code = await run(argv, t.value);
  return { code, out: t.out.join("\n"), err: t.err.join("\n") };
}

test("erp4 png --help lists every png subcommand", async () => {
  const { code, out } = await erp4("png", "--help");
  expect(code).toBe(0);
  expect(PNG_COMMANDS).toHaveLength(9);
  for (const command of PNG_COMMANDS) expect(out).toContain(`erp4 ${command.usage}`);
});

describe("subcommands", () => {
  test("clean clears a stray faint pixel and keeps the solid block", async () => {
    const input = await put(
      "in.png",
      picture(60, 60, [
        [5, 5, 30, 30, BLUE],
        [55, 55, 1, 1, [0, 0, 0, 10]],
      ]),
    );
    const { code, out } = await erp4("png", "clean", input, "--out", join(dir, "out.png"), "--json");
    expect(code).toBe(0);
    expect(JSON.parse(out).haze_cleared).toBe(1);
    const cleaned = await get("out.png");
    expect(cleaned.data[(55 * 60 + 55) * 4 + 3]).toBe(0);
    expect(cleaned.data[(10 * 60 + 10) * 4 + 3]).toBe(255);
  });

  test("slice writes one PNG per cell and slice.json; an empty cell exits 1 and records the problem", async () => {
    const sheet = await put(
      "sheet.png",
      picture(200, 100, [
        [20, 20, 40, 40, BLUE],
        [120, 30, 50, 30, BLUE],
      ]),
    );
    const ok = await erp4("png", "slice", sheet, "--grid", "1x2", "--out", join(dir, "pieces"));
    expect(ok.code).toBe(0);
    expect((await get("pieces/cell-0.png")).width).toBeGreaterThan(40);
    expect((await get("pieces/cell-1.png")).height).toBeGreaterThan(30);
    const summary = JSON.parse(await readFile(join(dir, "pieces/slice.json"), "utf8"));
    expect(summary.pieces.map((p: { file: string }) => p.file)).toEqual(["cell-0.png", "cell-1.png"]);

    const bad = await erp4("png", "slice", sheet, "--grid", "1x3", "--out", join(dir, "bad"));
    expect(bad.code).toBe(1);
    expect(bad.err).toMatch(/^slice found problems: /);
    expect(JSON.parse(await readFile(join(dir, "bad/slice.json"), "utf8")).problems.length).toBeGreaterThan(0);
  });

  test("layers stacks shade, detail and highlight as three rows", async () => {
    const input = await put(
      "car.png",
      picture(40, 30, [
        [0, 0, 40, 30, MAGENTA],
        [10, 10, 8, 8, BLUE],
      ]),
    );
    const { code, out } = await erp4("png", "layers", input, "--out", join(dir, "layered.png"), "--json");
    expect(code).toBe(0);
    expect(JSON.parse(out).key_share).toBeGreaterThan(0.9);
    const layered = await get("layered.png");
    expect([layered.width, layered.height]).toEqual([40, 90]);
  });

  test("tint puts one tinted copy per color side by side, from a raw or a layered input", async () => {
    const input = await put("car.png", picture(40, 30, [[0, 0, 40, 30, MAGENTA]]));
    expect((await erp4("png", "tint", input, "--colors", "#FF0000,#000000", "--out", join(dir, "t.png"))).code).toBe(0);
    const strip = await get("t.png");
    expect([strip.width, strip.height]).toEqual([80, 30]);
    expect(strip.data[0]).toBeGreaterThan(150);
    await erp4("png", "layers", input, "--out", join(dir, "layered.png"));
    const layered = join(dir, "layered.png");
    expect(
      (await erp4("png", "tint", layered, "--layered", "--colors", "#00FF00", "--out", join(dir, "g.png"))).code,
    ).toBe(0);
    expect((await get("g.png")).width).toBe(40);
  });

  test("sheet lays the inputs out with labels and a title on a solid or checker ground", async () => {
    const a = await put("a.png", picture(30, 20, [[0, 0, 30, 20, BLUE]]));
    const b = await put("b.png", picture(30, 20, [[0, 0, 30, 20, MAGENTA]]));
    const solid = await erp4(
      "png",
      "sheet",
      a,
      b,
      "--out",
      join(dir, "s.png"),
      "--background",
      "#202020",
      "--title",
      "Run 1",
    );
    expect(solid.code).toBe(0);
    const checker = await erp4("png", "sheet", a, b, "--out", join(dir, "c.png"), "--columns", "1");
    expect(checker.code).toBe(0);
    const [s, c] = [await get("s.png"), await get("c.png")];
    expect(s.width).toBeGreaterThan(c.width);
    expect(c.height).toBeGreaterThan(s.height - 30);
  });

  test("strip turns a grid into equal frames", async () => {
    const grid = await put(
      "grid.png",
      picture(200, 100, [
        [20, 20, 40, 60, BLUE],
        [130, 30, 40, 50, BLUE],
      ]),
    );
    const { code } = await erp4(
      "png",
      "strip",
      grid,
      "--grid",
      "1x2",
      "--frames",
      "2",
      "--frame",
      "32x48",
      "--out",
      join(dir, "strip.png"),
    );
    expect(code).toBe(0);
    const strip = await get("strip.png");
    expect([strip.width, strip.height]).toEqual([64, 48]);
  });

  test("nine fits a panel to the size and reports the band residual", async () => {
    const panel = await put("panel.png", picture(60, 60, [[0, 0, 60, 60, [240, 230, 210, 255]]]));
    const { code, out } = await erp4(
      "png",
      "nine",
      panel,
      "--size",
      "120x60",
      "--slice",
      "10,10,10,10",
      "--out",
      join(dir, "n.png"),
      "--json",
    );
    expect(code).toBe(0);
    expect(JSON.parse(out).residual).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    expect((await get("n.png")).width).toBe(120);
  });

  test("resize stretches, or contains without enlarging", async () => {
    const input = await put("in.png", picture(40, 20, [[0, 0, 40, 20, BLUE]]));
    expect((await erp4("png", "resize", input, "--size", "20x20", "--out", join(dir, "r.png"))).code).toBe(0);
    expect((await get("r.png")).height).toBe(20);
    expect(
      (await erp4("png", "resize", input, "--size", "20x20", "--fit", "contain", "--out", join(dir, "c.png"))).code,
    ).toBe(0);
    const contained = await get("c.png");
    expect(contained.data[(0 * 20 + 10) * 4 + 3]).toBe(0);
    expect(contained.data[(19 * 20 + 10) * 4 + 3]).toBe(255);
  });

  test("measure prints JSON readings, one object per file or an array for several", async () => {
    const even = await put("even.png", picture(40, 40, [[10, 10, 20, 20, MAGENTA]]));
    const uneven = await put(
      "uneven.png",
      picture(40, 40, [
        [10, 10, 20, 20, BLUE],
        [10, 30, 5, 5, BLUE],
      ]),
    );
    const one = await erp4("png", "measure", even);
    expect(one.code).toBe(0);
    expect(JSON.parse(one.out)).toMatchObject({
      width: 40,
      content: { x: 10, y: 10, width: 20, height: 20 },
      key_share: 1,
      symmetry: { silhouette: 1, color: 1 },
      despill_residue: { pixels: 0 },
    });
    const both = JSON.parse((await erp4("png", "measure", even, uneven)).out);
    expect(both.map((m: { file: string }) => m.file)).toEqual([even, uneven]);
    expect(both[1].symmetry.silhouette).toBeLessThan(1);
  });
});

describe("errors", () => {
  test("usage errors exit 2 with an English message", async () => {
    const input = await put("in.png", picture(10, 10, [[0, 0, 10, 10, BLUE]]));
    expect(await erp4("png", "clean", input)).toMatchObject({ code: 2, err: "--out is required" });
    expect((await erp4("png", "slice", input, "--grid", "two", "--out", dir)).err).toMatch(/--grid must look like 2x3/);
    expect((await erp4("png", "tint", input, "--colors", "red", "--out", join(dir, "x.png"))).code).toBe(2);
    expect((await erp4("png", "resize", "--size", "2x2", "--out", join(dir, "x.png"))).err).toBe(
      "one input PNG is required",
    );
  });

  test("a missing or broken file exits 1 with an English message", async () => {
    const missing = await erp4("png", "measure", join(dir, "nope.png"));
    expect(missing.code).toBe(1);
    expect(missing.err).toMatch(/^cannot read .*nope\.png: ENOENT$/);
    await writeFile(join(dir, "broken.png"), "not a png");
    const broken = await erp4("png", "measure", join(dir, "broken.png"));
    expect(broken).toMatchObject({ code: 1 });
    expect(broken.err).toMatch(/is not a usable PNG: not a PNG file/);
  });
});
