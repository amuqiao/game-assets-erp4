// `erp4 png <子命令>`（ADR-0038 §3）：本地 PNG 工序，只调 `@erp4/sdk/png`（与 Job 同一套实现），不调 api、不产件。
// 读写都是本地文件；错误消息为英文一行：用法错误退出 2，读写或工序失败退出 1。
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import {
  cleanAlpha,
  composeLayers,
  contactSheet,
  contentBox,
  cropImage,
  DEFAULT_KEY_COLOR,
  decodePng,
  encodePng,
  type FitAnchor,
  fitContain,
  gridLayout,
  gridToStrip,
  joinStrip,
  measureImage,
  nineSliceFit,
  parseHexColor,
  type Rgb,
  type RgbaImage,
  resizeRgba,
  rowOf,
  SHADE_LAYERS,
  sliceSheet,
  splitKeyLayers,
  stackRows,
} from "@erp4/sdk/png";
import { type Call, type Command, Failure, flag, text, UsageError } from "../cli-types.ts";

// ---- 参数与文件 ----------------------------------------------------------------------------------------------------

const required = (call: Call, name: string): string => {
  const value = text(call, name);
  if (value === undefined || value === "") throw new UsageError(`--${name} is required`);
  return value;
};

const inputs = (call: Call, min: number, max: number): string[] => {
  const files = [...call.positionals];
  if (files.length < min)
    throw new UsageError(min === 1 && max === 1 ? "one input PNG is required" : "input PNGs are required");
  if (files.length > max)
    throw new UsageError(`expected ${max === 1 ? "one input PNG" : `at most ${max} input PNGs`}, got ${files.length}`);
  return files;
};

/** `2x3` 这样的两个正整数。 */
function pair(value: string, what: string): [number, number] {
  const match = /^(\d+)x(\d+)$/i.exec(value);
  const [a, b] = match === null ? [0, 0] : [Number(match[1]), Number(match[2])];
  if (!(a > 0 && b > 0)) throw new UsageError(`${what} must look like 2x3 (two positive integers), got "${value}"`);
  return [a, b];
}

function integer(call: Call, name: string, fallback: number, min = 0): number {
  const raw = text(call, name);
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min)
    throw new UsageError(`--${name} must be an integer ≥ ${min}, got "${raw}"`);
  return value;
}

function decimal(call: Call, name: string, fallback: number, min: number, max: number): number {
  const raw = text(call, name);
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!(value >= min && value <= max))
    throw new UsageError(`--${name} must be a number in ${min}–${max}, got "${raw}"`);
  return value;
}

function color(value: string, what: string): Rgb {
  try {
    return parseHexColor(value);
  } catch {
    throw new UsageError(`${what} must be a #RRGGBB color, got "${value}"`);
  }
}

const keyOf = (call: Call) => {
  const key = text(call, "key") ?? DEFAULT_KEY_COLOR;
  color(key, "--key");
  return key;
};

async function load(path: string): Promise<RgbaImage> {
  let bytes: Uint8Array;
  try {
    bytes = await readFile(path);
  } catch (error) {
    throw new Failure(`cannot read ${path}: ${(error as NodeJS.ErrnoException).code ?? String(error)}`);
  }
  try {
    return decodePng(bytes);
  } catch (error) {
    throw new Failure(`${path} is not a usable PNG: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function save(path: string, content: Uint8Array | string): Promise<void> {
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  } catch (error) {
    throw new Failure(`cannot write ${path}: ${(error as NodeJS.ErrnoException).code ?? String(error)}`);
  }
}

/** 工序抛出的 RangeError（尺寸放不下、键色不支持……）转成一行失败。 */
function step<T>(what: string, run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (error instanceof UsageError || error instanceof Failure) throw error;
    throw new Failure(`${what} failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** 默认一行人读结果；`--json` 时输出 JSON。 */
function report(call: Call, human: string, json: unknown): number {
  call.io.out(flag(call, "json") ? JSON.stringify(json, null, 2) : human);
  return 0;
}

const json = { type: "boolean" } as const;
const str = { type: "string" } as const;

// ---- 子命令 --------------------------------------------------------------------------------------------------------

const clean: Command = {
  name: "png clean",
  usage: "png clean <in.png> --out <out.png> [--json]",
  summary: "Clear alpha haze (faint stray pixels) and lift near-opaque pixels to opaque",
  options: { out: str, json },
  async run(call) {
    const [input] = inputs(call, 1, 1) as [string];
    const out = required(call, "out");
    const image = await load(input);
    const { image: cleaned, readings } = step("clean", () => cleanAlpha(image));
    await save(out, encodePng(cleaned));
    return report(call, `${out}: ${readings.haze_cleared} haze pixels cleared, ${readings.lifted} lifted`, readings);
  },
};

const slice: Command = {
  name: "png slice",
  usage:
    "png slice <sheet.png> --grid <rows>x<columns> --out <dir> [--expected <n|n,n,…>] [--padding <px>] [--scale <s>] [--json]",
  summary: "Cut a sheet into one PNG per piece plus slice.json (pieces, cells, readings)",
  details: [
    "Pieces are written as cell-<i>.png (cell-<i>-<j>.png when a cell holds several), cells numbered from 0, row by row.",
    "--expected: pieces per cell, one number for all cells or one per cell (0 = the cell must stay empty); default 1.",
    "Any problem (empty cell, wrong piece count) writes slice.json with the problems and exits 1.",
  ],
  options: { grid: str, out: str, expected: str, padding: str, scale: str, json },
  async run(call) {
    const [input] = inputs(call, 1, 1) as [string];
    const [rows, columns] = pair(required(call, "grid"), "--grid");
    const dir = required(call, "out");
    const expectedRaw = text(call, "expected");
    const expected =
      expectedRaw === undefined
        ? undefined
        : expectedRaw.split(",").map((part) => {
            const n = Number(part);
            if (!Number.isInteger(n) || n < 0)
              throw new UsageError(`--expected must be integers ≥ 0, got "${expectedRaw}"`);
            return n;
          });
    if (expected !== undefined && expected.length !== 1 && expected.length !== rows * columns)
      throw new UsageError(`--expected needs 1 or ${rows * columns} numbers, got ${expected.length}`);
    const options = { padding: integer(call, "padding", 12), scale: decimal(call, "scale", 1, 0.01, 8) };
    const image = await load(input);
    const result = step("slice", () =>
      sliceSheet(
        image,
        {
          columns,
          rows,
          ...(expected === undefined ? {} : { expected: expected.length === 1 ? expected[0] : expected }),
        },
        options,
      ),
    );
    const files: string[] = [];
    const pieces = [];
    for (const piece of result.pieces) {
      const same = result.pieces.filter((p) => p.cell === piece.cell);
      const file = same.length === 1 ? `cell-${piece.cell}.png` : `cell-${piece.cell}-${same.indexOf(piece)}.png`;
      await save(join(dir, file), encodePng(piece.image));
      files.push(file);
      const { image: _image, ...readings } = piece;
      pieces.push({ file, width: piece.image.width, height: piece.image.height, ...readings });
    }
    const summary = {
      source: input,
      grid: { rows, columns },
      pieces,
      cells: result.cells,
      problems: result.problems,
      clean: result.clean,
      options: result.options,
    };
    await save(join(dir, "slice.json"), `${JSON.stringify(summary, null, 2)}\n`);
    if (result.problems.length > 0) throw new Failure(`slice found problems: ${result.problems.join("; ")}`);
    return report(call, `${dir}: ${files.length} pieces and slice.json`, summary);
  },
};

const layers: Command = {
  name: "png layers",
  usage: "png layers <in.png> --out <out.png> [--key <#FF00FF>] [--json]",
  summary: "Split by key color into shade / detail / highlight, stacked as three rows (the layered skin format)",
  options: { out: str, key: str, json },
  async run(call) {
    const [input] = inputs(call, 1, 1) as [string];
    const out = required(call, "out");
    const key = keyOf(call);
    const image = await load(input);
    const split = step("layers", () => splitKeyLayers(image, key));
    await save(out, encodePng(stackRows([split.shade, split.detail, split.highlight])));
    return report(
      call,
      `${out}: ${SHADE_LAYERS.join(" / ")}, key share ${split.readings.key_share.toFixed(3)}`,
      split.readings,
    );
  },
};

const tint: Command = {
  name: "png tint",
  usage: "png tint <in.png> --colors <#RRGGBB,…> --out <out.png> [--layered] [--key <#FF00FF>]",
  summary: "Tint a key-colored image (or an already layered one with --layered) in each color, side by side",
  options: { colors: str, out: str, layered: { type: "boolean" }, key: str },
  async run(call) {
    const [input] = inputs(call, 1, 1) as [string];
    const colors = required(call, "colors")
      .split(",")
      .map((c) => color(c.trim(), "--colors"));
    const out = required(call, "out");
    const key = keyOf(call);
    const image = await load(input);
    const tinted = step("tint", () => {
      const [shade, detail, highlight] = flag(call, "layered")
        ? [0, 1, 2].map((i) => rowOf(image, 3, i))
        : (({ shade: s, detail: d, highlight: h }) => [s, d, h])(splitKeyLayers(image, key));
      return joinStrip(
        colors.map((c) => composeLayers(shade as RgbaImage, detail as RgbaImage, highlight as RgbaImage, c)),
      );
    });
    await save(out, encodePng(tinted));
    call.io.out(`${out}: ${colors.length} tints`);
    return 0;
  },
};

const sheet: Command = {
  name: "png sheet",
  usage:
    "png sheet <a.png> <b.png>… --out <out.png> [--columns <n>] [--background checker|#RRGGBB] [--title <text>] [--labels <a,b,…>]",
  summary: "Lay PNGs out as a labelled comparison sheet",
  details: [
    "Labels default to the file names; --columns defaults to up to 4 per row; the background defaults to checker.",
    "Text is drawn in a small pixel font: letters, digits and - _ . , : / ( ) # + = % only.",
  ],
  options: { out: str, columns: str, background: str, title: str, labels: str },
  async run(call) {
    const files = inputs(call, 1, 256);
    const out = required(call, "out");
    const columns = integer(call, "columns", Math.min(4, files.length), 1);
    const ground = text(call, "background") ?? "checker";
    const background = ground === "checker" ? "checker" : color(ground, "--background");
    const labels = text(call, "labels")?.split(",") ?? files.map((f) => basename(f).replace(/\.png$/i, ""));
    if (labels.length !== files.length)
      throw new UsageError(`--labels has ${labels.length} entries for ${files.length} images`);
    const images: RgbaImage[] = [];
    for (const file of files) images.push(await load(file));
    const title = text(call, "title");
    const made = step("sheet", () =>
      contactSheet(
        images.map((image, i) => ({ image, label: labels[i] as string })),
        { columns, background, ...(title === undefined ? {} : { title }) },
      ),
    );
    await save(out, encodePng(made));
    call.io.out(`${out}: ${files.length} images, ${made.width}x${made.height}`);
    return 0;
  },
};

const strip: Command = {
  name: "png strip",
  usage:
    "png strip <grid.png> --grid <rows>x<columns> --frames <n> --frame <W>x<H> --out <out.png> [--opaque] [--padding <0–0.4>] [--anchor bottom|center] [--json]",
  summary: "Turn a grid of frames into a horizontal strip of equal frames",
  details: [
    "Transparent (default): each frame is cut to its content, all scaled by one factor and placed by --anchor (bottom: bottom-centred, default; center: centred on both axes).",
    "--opaque: each cell is centre-cropped to the frame's aspect and scaled to fill.",
  ],
  options: {
    grid: str,
    frames: str,
    frame: str,
    out: str,
    opaque: { type: "boolean" },
    padding: str,
    anchor: str,
    json,
  },
  async run(call) {
    const [input] = inputs(call, 1, 1) as [string];
    const [rows, columns] = pair(required(call, "grid"), "--grid");
    const frames = integer(call, "frames", rows * columns, 1);
    const [fw, fh] = pair(required(call, "frame"), "--frame");
    const out = required(call, "out");
    const padding = decimal(call, "padding", 0.06, 0, 0.4);
    const anchor = anchorOf(call);
    const image = await load(input);
    const result = step("strip", () =>
      gridToStrip(image, gridLayout(columns, rows, { width: image.width, height: image.height }), {
        frames,
        frame_width: fw,
        frame_height: fh,
        alpha: !flag(call, "opaque"),
        padding,
        anchor,
      }),
    );
    const readings = { scale: result.scale, empty: result.empty, extra: result.extra, cells: result.cells };
    if (result.empty.length > 0 || result.extra.length > 0)
      throw new Failure(
        `strip found empty cells [${result.empty.join(", ")}] or extra cells [${result.extra.join(", ")}]`,
      );
    await save(out, encodePng(result.strip));
    return report(call, `${out}: ${frames} frames of ${fw}x${fh}`, readings);
  },
};

const nine: Command = {
  name: "png nine",
  usage: "png nine <in.png> --size <W>x<H> --slice <top,right,bottom,left> --out <out.png> [--trim] [--json]",
  summary: "Fit a panel to a size with nine-slice margins and flatten the edge bands",
  details: ["--trim crops to the content box first (as the ui_image Job does for transparent panels)."],
  options: { size: str, slice: str, out: str, trim: { type: "boolean" }, json },
  async run(call) {
    const [input] = inputs(call, 1, 1) as [string];
    const [width, height] = pair(required(call, "size"), "--size");
    const margins = required(call, "slice").split(",").map(Number);
    if (margins.length !== 4 || margins.some((m) => !Number.isInteger(m) || m < 0))
      throw new UsageError(`--slice must be four integers ≥ 0 (top,right,bottom,left), got "${text(call, "slice")}"`);
    const [top, right, bottom, left] = margins as [number, number, number, number];
    const out = required(call, "out");
    const image = await load(input);
    const result = step("nine", () => {
      const box = flag(call, "trim") ? contentBox(image) : null;
      if (flag(call, "trim") && box === null) throw new Failure(`${input} is fully transparent, nothing to trim to`);
      return nineSliceFit(box === null ? image : cropImage(image, box), width, height, { top, right, bottom, left });
    });
    await save(out, encodePng(result.image));
    return report(call, `${out}: ${width}x${height}, band residual ${JSON.stringify(result.residual)}`, {
      scale: result.scale,
      residual: result.residual,
    });
  },
};

function anchorOf(call: Call): FitAnchor {
  const anchor = text(call, "anchor") ?? "bottom";
  if (anchor !== "bottom" && anchor !== "center")
    throw new UsageError(`--anchor must be bottom or center, got "${anchor}"`);
  return anchor;
}

const resize: Command = {
  name: "png resize",
  usage: "png resize <in.png> --size <W>x<H> --out <out.png> [--fit stretch|contain] [--anchor bottom|center]",
  summary:
    "Resize by area average; contain keeps the aspect on a transparent canvas, never enlarging, placed by --anchor (bottom-centred by default)",
  options: { size: str, out: str, fit: str, anchor: str },
  async run(call) {
    const [input] = inputs(call, 1, 1) as [string];
    const [width, height] = pair(required(call, "size"), "--size");
    const out = required(call, "out");
    const fit = text(call, "fit") ?? "stretch";
    if (fit !== "stretch" && fit !== "contain") throw new UsageError(`--fit must be stretch or contain, got "${fit}"`);
    const image = await load(input);
    const resized = step("resize", () =>
      fit === "stretch" ? resizeRgba(image, width, height) : fitContain(image, width, height, anchorOf(call)),
    );
    await save(out, encodePng(resized));
    call.io.out(`${out}: ${width}x${height}`);
    return 0;
  },
};

const measure: Command = {
  name: "png measure",
  usage: "png measure <in.png>… [--key <#FF00FF>]",
  summary: "Print JSON readings: size, content box, alpha shares, key share, left-right symmetry, despill residue",
  details: ["One file prints one object; several print an array of { file, … }."],
  options: { key: str },
  async run(call) {
    const files = inputs(call, 1, 256);
    const key = keyOf(call);
    const results = [];
    for (const file of files) {
      const image = await load(file);
      results.push({ file, ...step("measure", () => measureImage(image, key)) });
    }
    call.io.out(JSON.stringify(files.length === 1 ? results[0] : results, null, 2));
    return 0;
  },
};

/** `erp4 png` 的全部子命令（顺序即帮助里的顺序）。 */
export const PNG_COMMANDS: readonly Command[] = [clean, slice, layers, tint, sheet, strip, nine, resize, measure];
