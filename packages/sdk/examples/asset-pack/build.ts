// 素材包的示例包（ADR-0044 §7）：正样本给导入器与读取器当对拍样例，负样本逐条对应一条拒收规则。内容全由这里的代码确定性
// 地生成（`pnpm contract:export` 写盘，漂移测试比对）：图片是小块的确定性 PNG，音频是极短的 WAV，锚点、边距与循环点取
// 不对称的值，好让 y 翻转、顺序一类的实现错误露出来。每个示例一个目录：`asset-pack.json`、文件、`expect.json`。

import { ASSET_PACK_FILE_NAME, type AssetPackDocument } from "../../src/asset-pack/schema.ts";
import { sha256Hex } from "../../src/asset-pack/sha256.ts";
import { encodeWav } from "../../src/audio/wav.ts";
import { canonicalJson } from "../../src/canonical-json.ts";
import { encodePng } from "../../src/png/index.ts";

/** 示例在读取器上的期望：`ok`（可有跳过与拒收的条目）、`rejected`（整包拒绝，带第一条问题的代码）。 */
export interface ExampleExpectation {
  /** 提交的 JSON Schema 是否接受这份索引（跨条目规则与摘要、版本之外的问题 schema 管不到）。 */
  readonly schema_valid: boolean;
  readonly reader: {
    readonly outcome: "ok" | "rejected";
    /** `rejected` 时第一条问题的代码。 */
    readonly code?: string;
    /** `ok` 时：可用的条目键、跳过的、拒收的条目数。 */
    readonly entries?: readonly string[];
    readonly skipped?: number;
    readonly rejected?: number;
  };
}

export interface Example {
  /** `positive/<名>` 或 `negative/<名>`。 */
  readonly dir: string;
  readonly files: ReadonlyMap<string, Uint8Array>;
  readonly expect: ExampleExpectation;
}

const GENERATOR = { name: "erp4", contract: "M13" } as const;
const ALBUM = {
  id: "00000000-0000-4000-8000-0000000000a1",
  name: "toy.art",
  revision: 3,
  published_at: "2026-12-14T00:00:00.000Z",
};
const DIGEST = "4bbe3f0d77874465ff09996dbbf2ea75a340fa4e6d64739d41ad1b7a3b5fdfb7";

/** 确定性的小 PNG：像素由位置与种子算出。 */
function png(width: number, height: number, seed: number): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      data[at] = (x * 255) / Math.max(1, width - 1);
      data[at + 1] = (y * 255) / Math.max(1, height - 1);
      data[at + 2] = (seed * 37) % 256;
      data[at + 3] = 255;
    }
  return encodePng({ width, height, data, channels: 4 });
}

/** 确定性的极短 WAV（单声道 16 位，三角波）。 */
function wav(frames: number, sampleRate: number): Uint8Array {
  const samples = new Float32Array(frames);
  for (let i = 0; i < frames; i += 1) samples[i] = 0.5 * (1 - Math.abs(((i % 64) - 32) / 16));
  return encodeWav({ sampleRate, channels: [samples] });
}

type Blocks = Record<string, unknown>;
interface Item {
  readonly key: string;
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly media_type: string;
  readonly kind: string;
  readonly blocks: Blocks;
  readonly extra?: Record<string, unknown>;
}

let counter = 0;
const entryOf = (item: Item): Record<string, unknown> => {
  counter += 1;
  return {
    key: item.key,
    slot_id: `00000000-0000-4000-8000-${String(counter).padStart(12, "0")}`,
    target: item.key,
    part: null,
    variant: 1,
    group: null,
    kind: item.kind,
    path: item.path,
    media_type: item.media_type,
    size_bytes: item.bytes.byteLength,
    sha256: sha256Hex(item.bytes),
    item_id: `00000000-0000-4000-8000-${String(1000 + counter).padStart(12, "0")}`,
    ...item.blocks,
    ...item.extra,
  };
};

const image = (
  key: string,
  width: number,
  height: number,
  seed: number,
  blocks: Blocks,
  extra?: Record<string, unknown>,
  bytes: Uint8Array = png(width, height, seed),
): Item => ({
  key,
  path: `${key}.png`,
  bytes,
  media_type: "image/png",
  kind: "image",
  blocks: {
    image: { width, height, scale: 1, color_space: "srgb", alpha: "straight", trimmed: false },
    ...blocks,
  },
  ...(extra === undefined ? {} : { extra }),
});

const audio = (
  key: string,
  frames: number,
  blocks: Record<string, unknown>,
  extra?: Record<string, unknown>,
): Item => ({
  key,
  path: `${key}.wav`,
  bytes: wav(frames, 48_000),
  media_type: "audio/wav",
  kind: "audio",
  blocks: {
    audio: {
      type: "SFX",
      codec: "wav_pcm16",
      sample_rate: 48_000,
      channels: 1,
      sample_frames: frames,
      duration_ms: Math.round((frames * 1000) / 48_000),
      loop: null,
      loudness: { integrated_lufs: -16.4, true_peak_dbtp: -1.2, sample_peak_dbfs: null },
      ...blocks,
    },
  },
  ...(extra === undefined ? {} : { extra }),
});

const grid = (frame_width: number, frame_height: number, columns: number, rows: number, frames: number) => ({
  grid: { frame_width, frame_height, columns, rows, frames, margin: 0, spacing: 0 },
});

interface PackOptions {
  readonly entries: readonly Record<string, unknown>[];
  readonly header?: Partial<AssetPackDocument>;
}

function pack(options: PackOptions): AssetPackDocument {
  return {
    format: "erp4.asset-pack",
    version: "1.0",
    generator: GENERATOR,
    game_id: "pixel-bus",
    pack: "toy.art",
    album: ALBUM,
    manifest_digest: DIGEST,
    delivery: true,
    projection: false,
    extensions_used: [],
    extensions_required: [],
    entries: [...options.entries].sort((a, b) => ((a.key as string) < (b.key as string) ? -1 : 1)) as never,
    ...options.header,
  } as AssetPackDocument;
}

/** 一个示例目录：索引（规范 JSON、两空格缩进、末尾换行）加文件与期望。 */
function example(
  dir: string,
  items: readonly Item[],
  document: AssetPackDocument,
  expect: ExampleExpectation,
  raw: string | null = null,
): Example {
  const files = new Map<string, Uint8Array>();
  for (const item of items) files.set(`${dir}/${item.path}`, item.bytes);
  files.set(`${dir}/${ASSET_PACK_FILE_NAME}`, new TextEncoder().encode(raw ?? `${canonicalJson(document, 2)}\n`));
  files.set(`${dir}/expect.json`, new TextEncoder().encode(`${canonicalJson(expect, 2)}\n`));
  return { dir, files, expect };
}

const ok = (entries: readonly string[], extra: Partial<ExampleExpectation["reader"]> = {}): ExampleExpectation => ({
  schema_valid: true,
  reader: { outcome: "ok", entries, skipped: 0, rejected: 0, ...extra },
});
const rejects = (code: string, schema_valid = true): ExampleExpectation => ({
  schema_valid,
  reader: { outcome: "rejected", code },
});

/** 同一个示例包里每个条目的 slot_id、item_id 按构造顺序编号：每次构建从头数，输出才稳定。 */
export function buildExamples(): Example[] {
  counter = 0;
  const examples: Example[] = [];
  const add = (
    dir: string,
    items: readonly Item[],
    expect: ExampleExpectation,
    header?: Partial<AssetPackDocument>,
    edit?: (entries: Record<string, unknown>[]) => Record<string, unknown>[],
  ) => {
    const entries = items.map(entryOf);
    examples.push(
      example(
        dir,
        items,
        pack({ entries: edit === undefined ? entries : edit(entries), ...(header === undefined ? {} : { header }) }),
        expect,
      ),
    );
  };

  // ---- 正样本 ----------------------------------------------------------------------------------------------------
  add("positive/single-image", [image("icon.star", 16, 16, 1, grid(16, 16, 1, 1, 1))], ok(["icon.star"]));

  add(
    "positive/grid",
    [
      image("fx.spark", 16, 16, 2, {
        ...grid(8, 8, 2, 2, 3),
        pivot: { x: 0.25, y: 0.75 },
        anchors: [{ name: "tip", x: 0.125, y: 0.875 }],
      }),
    ],
    ok(["fx.spark"]),
  );

  // 分层：图里自上而下是 shade、detail、highlight（行 0、1、2），合成顺序却是 shade → highlight → detail。
  add(
    "positive/layered",
    [
      image(
        "car.body",
        12,
        24,
        3,
        {
          ...grid(12, 8, 1, 1, 1),
          layers: [
            { name: "shade", row: 0, blend: "multiply", tint: true },
            { name: "highlight", row: 2, blend: "screen", tint: false },
            { name: "detail", row: 1, blend: "normal", tint: false },
          ],
          anchors: [
            { name: "count", x: 0.5, y: 0.42 },
            { name: "hinge", x: 0.1469, y: 0.0944 },
          ],
        },
        {
          extensions: {
            "pixel-bus": { channel: "door", states: ["closed"], palette_face: "pixel-bus.palette-face@1" },
          },
        },
        encodePng({ width: 12, height: 24, data: new Uint8Array(12 * 24 * 4).fill(255, 0, 12 * 8 * 4), channels: 4 }),
      ),
    ],
    ok(["car.body"]),
    { extensions_used: ["pixel-bus"] },
  );

  add(
    "positive/nine-slice",
    [image("ui.button", 24, 12, 4, { ...grid(8, 12, 3, 1, 3), nine_slice: { left: 3, top: 4, right: 2, bottom: 1 } })],
    ok(["ui.button"]),
  );

  // 零件：车身与左右门同一次生成（group 相同），目标相同、零件名不同。
  add(
    "positive/parts",
    [
      image("car.body", 16, 8, 5, { ...grid(16, 8, 1, 1, 1), anchors: [{ name: "doorl", x: 0.15, y: 0.1 }] }),
      image("car.body.doorl", 8, 8, 6, { ...grid(8, 8, 1, 1, 1), pivot: { x: 0.49, y: 0.75 } }),
      image("car.body.doorr", 8, 8, 7, { ...grid(8, 8, 1, 1, 1), pivot: { x: 0.51, y: 0.75 } }),
    ],
    ok(["car.body", "car.body.doorl", "car.body.doorr"]),
    undefined,
    (entries) =>
      entries.map((e) => ({
        ...e,
        group: "bus-1",
        target: "car.body",
        part: e.key === "car.body" ? null : e.key === "car.body.doorl" ? "doorL" : "doorR",
      })),
  );

  add(
    "positive/rotation-sfx",
    [audio("sfx.hit", 960, {}), audio("sfx.hit.2", 1200, {}), audio("sfx.hit.3", 720, {})],
    ok(["sfx.hit", "sfx.hit.2", "sfx.hit.3"]),
    undefined,
    (entries) => entries.map((e, i) => ({ ...e, target: "sfx.hit", variant: i + 1 })),
  );

  add(
    "positive/loop-music",
    [
      audio("music.menu", 4800, {
        type: "MUSIC",
        channels: 1,
        loop: { start_sample: 480, end_sample: 4800 },
        loudness: { integrated_lufs: null, true_peak_dbtp: null, sample_peak_dbfs: -3.5 },
      }),
    ],
    ok(["music.menu"]),
  );

  // 不认识的种类：读者跳过并告警，其余照常用。
  add(
    "positive/unknown-kind",
    [image("icon.star", 16, 16, 1, grid(16, 16, 1, 1, 1))],
    ok(["icon.star"], { skipped: 1 }),
    undefined,
    (entries) => [
      ...entries,
      {
        key: "boss.spine",
        slot_id: "00000000-0000-4000-8000-0000000000f1",
        kind: "spine",
        path: "boss.spine.json",
        media_type: "application/json",
        size_bytes: 2,
        sha256: sha256Hex(new TextEncoder().encode("{}")),
        item_id: "00000000-0000-4000-8000-0000000000f2",
        skeleton: { bones: 3 },
      },
    ],
  );

  // ---- 负样本 ----------------------------------------------------------------------------------------------------
  const star = () => image("icon.star", 16, 16, 1, grid(16, 16, 1, 1, 1));
  const addBroken = (
    name: string,
    items: readonly Item[],
    expect: ExampleExpectation,
    header?: Partial<AssetPackDocument>,
    edit?: (entries: Record<string, unknown>[]) => Record<string, unknown>[],
  ) => add(`negative/${name}`, items, expect, header, edit);

  addBroken("unknown-major", [star()], rejects("UNSUPPORTED_MAJOR", false), { version: "2.0" });
  addBroken("unknown-required-extension", [star()], rejects("EXTENSION_REQUIRED_UNKNOWN"), {
    extensions_used: ["acme"],
    extensions_required: ["acme"],
  });
  addBroken(
    "unknown-enum",
    [
      image("icon.star", 16, 16, 1, grid(16, 16, 1, 1, 1)),
      image("car.body", 12, 16, 3, {
        ...grid(12, 8, 1, 1, 1),
        layers: [
          { name: "shade", row: 0, blend: "multiply", tint: true },
          { name: "detail", row: 1, blend: "overlay", tint: false },
        ],
      }),
    ],
    { schema_valid: false, reader: { outcome: "ok", entries: ["icon.star"], skipped: 0, rejected: 1 } },
  );
  addBroken("sha256-mismatch", [star()], rejects("FILE_SHA256_MISMATCH"), undefined, (entries) =>
    entries.map((e) => ({ ...e, sha256: "0".repeat(64) })),
  );
  addBroken("projection", [star()], rejects("NOT_A_DELIVERY"), { delivery: false, projection: true });
  addBroken(
    "key-duplicate",
    [image("dup", 16, 16, 1, grid(16, 16, 1, 1, 1)), image("dup", 16, 16, 2, grid(16, 16, 1, 1, 1))],
    rejects("KEY_DUPLICATE"),
    undefined,
    (entries) => entries.map((e, i) => ({ ...e, target: `t${i}`, path: `dup-${i}.png` })),
  );
  addBroken(
    "tuple-duplicate",
    [image("a.one", 16, 16, 1, grid(16, 16, 1, 1, 1)), image("a.two", 16, 16, 2, grid(16, 16, 1, 1, 1))],
    rejects("TUPLE_DUPLICATE"),
    undefined,
    (entries) => entries.map((e) => ({ ...e, target: "a" })),
  );
  addBroken(
    "variant-gap",
    [audio("sfx.hit", 960, {}), audio("sfx.hit.3", 960, {})],
    rejects("VARIANT_GAP"),
    undefined,
    (entries) => entries.map((e, i) => ({ ...e, target: "sfx.hit", variant: i === 0 ? 1 : 3 })),
  );
  addBroken(
    "part-with-variant",
    [image("x.door", 8, 8, 1, grid(8, 8, 1, 1, 1)), image("x.door.2", 8, 8, 2, grid(8, 8, 1, 1, 1))],
    rejects("PART_VARIANT"),
    undefined,
    (entries) => entries.map((e, i) => ({ ...e, target: "x", part: "door", variant: i + 1 })),
  );
  addBroken("bad-key-charset", [image("Car.Body", 16, 16, 1, grid(16, 16, 1, 1, 1)), star()], {
    schema_valid: false,
    reader: { outcome: "ok", entries: ["icon.star"], skipped: 0, rejected: 1 },
  });
  addBroken("grid-not-divisible", [image("ui.strip", 25, 8, 1, grid(8, 8, 3, 1, 3))], rejects("GRID_MISMATCH"));
  addBroken(
    "assembly-mixed",
    [image("car.body", 16, 8, 5, grid(16, 8, 1, 1, 1)), image("car.body.doorl", 8, 8, 6, grid(8, 8, 1, 1, 1))],
    rejects("ASSEMBLY_MIXED"),
    undefined,
    (entries) =>
      entries.map((e) => ({
        ...e,
        target: "car.body",
        part: e.key === "car.body" ? null : "doorL",
        group: e.key === "car.body" ? "bus-1" : null,
      })),
  );
  return examples;
}
