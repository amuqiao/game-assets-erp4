import { readFileSync } from "node:fs";
import { type DeliveryMapping, defineGame, type ExportSnapshot } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import {
  ASSET_PACK_CONTRACT,
  assetPackExporter,
  deliveryProductIssues,
  exportImageAssetPack,
} from "../../application/asset-pack.ts";
import { exporterOf, hasExporter } from "../../application/operators.ts";

const mapping: DeliveryMapping = () => ({
  kind: "image",
  blocks: {
    grid: { frame_width: 4, frame_height: 4, columns: 1, rows: 1, frames: 1, margin: 0, spacing: 0 },
    image: { width: 4, height: 4, scale: 1, color_space: "srgb", alpha: "straight", trimmed: false },
  } as never,
});
const game = (delivery?: DeliveryMapping) =>
  defineGame({
    id: "g",
    title: "g",
    errorPrefix: "G",
    products: [
      { id: "p", title: "p", attributes: [], title_attribute: "t", ...(delivery ? { delivery } : {}) } as never,
    ],
    jobs: [],
  });

const snapshot = (names: string[]): ExportSnapshot => ({
  album: {
    id: "a",
    game_id: "g",
    name: "n",
    revision: 1,
    published_at: "2026-12-14T00:00:00.000Z",
    exporter: "asset-pack",
    format: "asset-pack",
    manifest: null,
  },
  slots: names.map((name, i) => ({
    slot_id: `s${i}`,
    name,
    target: name,
    part: null,
    variant: 1,
    spec: null,
    state: "ACTIVE" as const,
    title: null,
    cells: [
      {
        cell_id: `c${i}`,
        item: {
          item_id: `i${i}`,
          product: "p",
          title: "t",
          attributes: {},
          grade: "none",
          recommended: false,
          content: new TextEncoder().encode(`png-${i}`),
          media_type: "image/png",
          sha256: "0".repeat(63) + i,
          media: { sample_frames: null },
          sources: [],
        },
      },
    ],
  })),
  sources: {},
});

describe("asset-pack exporter", () => {
  test("is the platform's for every game", () => {
    expect(hasExporter(game(), "asset-pack")).toBe(true);
    expect(exporterOf(game(), "asset-pack")?.format).toBe("asset-pack");
  });

  test("an index plus the files; the same snapshot gives the same bytes", async () => {
    const exporter = assetPackExporter(game(mapping));
    const a = await exporter.export(snapshot(["b", "a"]));
    const b = await exporter.export(snapshot(["b", "a"]));
    if (!("files" in a) || !("files" in b)) throw new Error(JSON.stringify(a));
    expect(a.files.map((f) => f.name)).toEqual(["asset-pack.json", "a.png", "b.png"]);
    expect(Buffer.from(a.files[0]?.bytes as Uint8Array).equals(Buffer.from(b.files[0]?.bytes as Uint8Array))).toBe(
      true,
    );
  });

  test("a product without a mapping is a problem located to the cell", async () => {
    const out = await assetPackExporter(game()).export(snapshot(["a"]));
    expect(out).toEqual({ problems: [expect.objectContaining({ slot_index: 0, cell_id: "c0", code: "NO_DELIVERY" })] });
  });

  test("a slot key that is not a delivery key never reaches the pack", () => {
    expect(deliveryProductIssues(game(), [{ product_id: "p", path: [] }])).toHaveLength(1);
    expect(deliveryProductIssues(game(mapping), [{ product_id: "p", path: [] }])).toHaveLength(0);
  });
});

test("the contract milestone written into pack headers is the delivered one", () => {
  const text = readFileSync(new URL("../../../../tooling/contract-milestone.ts", import.meta.url), "utf8");
  expect(text).toContain(`CONTRACT_MILESTONE = "${ASSET_PACK_CONTRACT}"`);
});

test("delivery content errors block export and identify the offending cell", async () => {
  const g = game(mapping);
  const out = await assetPackExporter({
    ...g,
    products: g.products.map((p) => ({
      ...p,
      delivery_check: (slot) => (slot.target === "bad" ? () => ["bad bytes"] : undefined),
    })),
  }).export(snapshot(["good", "bad"]));
  expect(out).toMatchObject({ problems: [{ code: "DELIVERY_CONTENT_INVALID", cell_id: "c1" }] });
});

test("image export projects a single slot, records its source and leaves the original output unchanged", async () => {
  const input = snapshot(["cover", "other"]);
  const options = { slot_id: "s0", format: "WEBP", quality: 81 } as const;
  const gameModule = game(mapping);
  const bytes = new Uint8Array([1, 2, 3]);
  const calls: string[] = [];
  const encode = async (source: Uint8Array) => {
    calls.push(new TextDecoder().decode(source));
    return bytes;
  };
  const exported = await exportImageAssetPack(input, gameModule, options, encode, new AbortController().signal);
  expect(calls).toEqual(["png-0"]);
  if (!("files" in exported)) throw new Error(JSON.stringify(exported));
  expect(exported.files.map((file) => file.name)).toEqual(["asset-pack.json", "cover.webp", "other.png"]);
  const index = JSON.parse(new TextDecoder().decode(exported.files[0]?.bytes));
  expect(index).toMatchObject({
    projection: true,
    delivery: false,
    album: { id: "a", revision: 1 },
    entries: [
      {
        item_id: "i0",
        media_type: "image/webp",
        path: "cover.webp",
        size_bytes: bytes.length,
        image: { width: 4, height: 4 },
        extensions: { erp4: { image_export: { format: "webp", quality: 81, source_sha256: "0".repeat(64) } } },
      },
      { item_id: "i1", media_type: "image/png", path: "other.png" },
    ],
  });
  const original = assetPackExporter(gameModule).export(input);
  expect("files" in original && original.files.map((file) => file.name)).toEqual([
    "asset-pack.json",
    "cover.png",
    "other.png",
  ]);
  const refused = await exportImageAssetPack(
    input,
    gameModule,
    { ...options, format: "JPEG" },
    encode,
    new AbortController().signal,
  );
  expect(refused).toMatchObject({ problems: [{ slot_index: 0, cell_id: "c0" }] });
  expect(calls).toHaveLength(1);
});
