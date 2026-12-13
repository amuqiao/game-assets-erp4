// 交付包（ADR-0042 §9–§10，B2-0013）：槽规格的 schema 与推出的条件（皮肤图、界面图、音频），两个导出器写的文件与
// `pack.json`，同一个零件套混用被拒、有问题的格一次列全并定位。条件的数值取自规格与令牌，断言不变量不锁具体数。
import type { ExportSnapshot, ExportSnapshotItem } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { beadBus2Game } from "../../module.ts";
import { AUDIO_TOKENS } from "../../src/server/audio/index.ts";
import { assemblyProblems, exportAudioPack, exportSkinPack } from "../../src/server/export/delivery.ts";

const product = (id: string) => {
  const found = beadBus2Game.products.find((p) => p.id === id);
  if (found?.slot_spec === undefined) throw new Error(`${id} declares no slot spec`);
  return found.slot_spec;
};
const conditionsOf = (id: string, spec: unknown) => {
  const declared = product(id);
  return declared.conditions(declared.schema.parse(spec));
};
const eq = (conditions: readonly { attribute: string; op: string; value?: unknown }[], attribute: string) =>
  conditions.find((c) => c.attribute === attribute && c.op === "EQ")?.value;

describe("slot specs", () => {
  test("the three asset products prefer items named for the slot by target_slot", () => {
    for (const id of ["skin_image", "ui_image", "audio"])
      expect(beadBus2Game.products.find((p) => p.id === id)?.slot_attribute).toBe("target_slot");
  });

  test("skin_image: frame width, frames, height = frame height × layers, alpha; lists compare in order", () => {
    const plain = conditionsOf("skin_image", { frame_width: 64, frame_height: 48, frames: 4, alpha: true });
    expect([eq(plain, "frame_width"), eq(plain, "frames"), eq(plain, "height"), eq(plain, "alpha")]).toEqual([
      64,
      4,
      48,
      true,
    ]);
    expect(plain.map((c) => c.attribute)).not.toContain("layers");
    const layered = conditionsOf("skin_image", {
      frame_width: 64,
      frame_height: 48,
      frames: 1,
      alpha: true,
      layers: ["shade", "highlight", "detail"],
      states: ["idle"],
      channel: "pose",
      anchors: ["hinge", "plate"],
    });
    expect(eq(layered, "height")).toBe(48 * 3);
    expect(eq(layered, "layers")).toEqual(["shade", "highlight", "detail"]);
    expect(eq(layered, "anchor_names")).toEqual(["hinge", "plate"]);
    expect(eq(layered, "channel")).toBe("pose");
  });

  test("skin_image: a spec that cannot be drawn is refused with its reasons", () => {
    const schema = product("skin_image").schema;
    const bad = (spec: object) =>
      schema.safeParse({ frame_width: 64, frame_height: 48, frames: 1, alpha: true, ...spec });
    expect(bad({ states: ["a", "b"] }).success).toBe(false);
    expect(bad({ layers: ["a", "a"] }).success).toBe(false);
    expect(bad({ frames: 99 }).success).toBe(false);
    expect(bad({ frame_width: 2000, frames: 2 }).success).toBe(false);
    expect(bad({ unknown: 1 }).success).toBe(false);
    expect(bad({}).success).toBe(true);
  });

  test("ui_image: width is the frame width, four margins, frames default to one", () => {
    const spec = { width: 96, height: 48, alpha: true, slice: { top: 8, right: 12, bottom: 8, left: 12 } };
    const conditions = conditionsOf("ui_image", spec);
    expect([eq(conditions, "frame_width"), eq(conditions, "height"), eq(conditions, "frames")]).toEqual([96, 48, 1]);
    expect([eq(conditions, "slice_top"), eq(conditions, "slice_right"), eq(conditions, "slice_left")]).toEqual([
      8, 12, 12,
    ]);
    const schema = product("ui_image").schema;
    expect(schema.safeParse({ ...spec, slice: { top: 8, right: 60, bottom: 8, left: 60 } }).success).toBe(false);
    expect(schema.safeParse({ ...spec, slice: { top: 30, right: 1, bottom: 30, left: 1 } }).success).toBe(false);
  });

  test("audio: type, canonical, loudness within the token's target ± tolerance, a target slot; loop and length when asked", () => {
    const conditions = conditionsOf("audio", { type: "SFX", loop: true, max_duration_ms: 3000 });
    expect(eq(conditions, "type")).toBe("SFX");
    expect(eq(conditions, "canonical")).toBe(true);
    expect(eq(conditions, "loopable")).toBe(true);
    const range = conditions.find((c) => c.attribute === "loudness_lufs");
    const { target_lufs } = AUDIO_TOKENS.sfx;
    expect(range).toMatchObject({
      op: "RANGE",
      value: {
        min: target_lufs - AUDIO_TOKENS.loudness_tolerance_lu,
        max: target_lufs + AUDIO_TOKENS.loudness_tolerance_lu,
      },
    });
    expect(conditions.some((c) => c.attribute === "target_slot" && c.op === "EXISTS")).toBe(true);
    expect(conditions.find((c) => c.attribute === "duration_ms")).toMatchObject({ op: "RANGE", value: { max: 3000 } });
    const once = conditionsOf("audio", { type: "MUSIC", loop: false });
    expect(once.map((c) => c.attribute)).not.toContain("loopable");
    expect(once.map((c) => c.attribute)).not.toContain("duration_ms");
  });
});

const item = (
  id: string,
  productId: string,
  attributes: Record<string, unknown>,
  media = "image/png",
): ExportSnapshotItem => ({
  item_id: id,
  product: productId,
  title: id,
  attributes: attributes as ExportSnapshotItem["attributes"],
  grade: "none",
  recommended: false,
  content: new TextEncoder().encode(`bytes-${id}`),
  media_type: media,
  sha256: `sha-${id}`,
  media: { sample_frames: null },
  sources: [],
});

const snapshot = (slots: readonly { name: string; item: ExportSnapshotItem }[]): ExportSnapshot => ({
  album: {
    id: "album-1",
    game_id: "bead-bus2",
    name: "皮肤册",
    revision: 3,
    published_at: "2026-12-13T00:00:00.000Z",
    exporter: "bead-bus2.skin",
    format: "bead-bus2.skin",
    manifest: { game_id: "bead-bus2", pack: "toy.art", digest: "d".repeat(64) },
  },
  slots: slots.map((s, i) => ({
    slot_id: `s${i}`,
    name: s.name,
    target: s.name,
    part: null,
    variant: 1,
    spec: null,
    state: "ACTIVE" as const,
    title: null,
    cells: [{ cell_id: `c${i}`, item: s.item }],
  })),
  sources: {},
});

const packOf = (output: ReturnType<typeof exportSkinPack>) => {
  if (!("files" in output)) throw new Error(JSON.stringify(output));
  const pack = output.files.find((f) => f.name === "pack.json");
  return { files: output.files, pack: JSON.parse(new TextDecoder().decode(pack?.bytes)) };
};

describe("exporters", () => {
  test("both are delivery exporters that read no sources and declare the attributes they hand over", () => {
    for (const format of ["bead-bus2.skin", "bead-bus2.audio"]) {
      const exporter = beadBus2Game.exporters?.find((e) => e.format === format);
      expect(exporter?.needs_source_bytes).toBe(false);
      expect(exporter?.pack_attributes?.length).toBeGreaterThan(0);
    }
  });

  test("skin pack: <slot>.png per slot, files named in pack.json with the attributes the game writes back", () => {
    const body = item("body", "skin_image", {
      frame_width: 64,
      frames: 1,
      width: 64,
      height: 144,
      layers: ["shade", "highlight", "detail"],
      anchors: ["hinge@0.1,0.5"],
      anchor_names: ["hinge"],
    });
    const button = item("button", "ui_image", {
      frame_width: 96,
      frames: 1,
      width: 96,
      height: 48,
      slice_top: 8,
      slice_right: 12,
      slice_bottom: 8,
      slice_left: 12,
    });
    const { files, pack } = packOf(
      exportSkinPack(
        snapshot([
          { name: "car.body", item: body },
          { name: "ui.button", item: button },
        ]),
      ),
    );
    expect(files.map((f) => f.name)).toEqual(["pack.json", "car.body.png", "ui.button.png"]);
    expect(pack).toMatchObject({
      format: "erp4.pack/1",
      delivery: true,
      pack: "toy.art",
      manifest_digest: "d".repeat(64),
    });
    expect(pack.files[0]).toMatchObject({
      slot: "car.body",
      path: "car.body.png",
      item_id: "body",
      attributes: { frame_width: 64, frame_height: 48, anchors: ["hinge@0.1,0.5"], anchor_names: ["hinge"] },
    });
    expect(pack.files[1].attributes).toMatchObject({
      slice_top: 8,
      slice_right: 12,
      slice_bottom: 8,
      slice_left: 12,
      frame_height: 48,
    });
    // The bytes are the item's own.
    expect(new TextDecoder().decode(files[1]?.bytes)).toBe("bytes-body");
  });

  test("skin pack: a part set must come from one generation; every offending cell is listed with its place", () => {
    const part = (id: string, assembly?: string) =>
      item(id, "skin_image", {
        frame_width: 64,
        frames: 1,
        width: 64,
        height: 48,
        ...(assembly === undefined ? {} : { assembly }),
      });
    const same = snapshot([
      { name: "car.body", item: part("a", "car-1") },
      { name: "car.body.doorL", item: part("b", "car-1") },
      { name: "car.body.doorR", item: part("c", "car-1") },
    ]);
    expect(exportSkinPack(same)).toHaveProperty("files");
    const mixed = snapshot([
      { name: "car.body", item: part("a", "car-1") },
      { name: "car.body.doorL", item: part("b", "car-2") },
      { name: "car.body.doorR", item: part("c") },
      { name: "wheel", item: part("d") },
    ]);
    const output = exportSkinPack(mixed);
    if (!("problems" in output)) throw new Error("expected a refusal");
    expect(output.problems.map((p) => [p.slot_index, p.cell_id, p.code])).toEqual([
      [0, "c0", "ASSEMBLY_MIXED"],
      [1, "c1", "ASSEMBLY_MIXED"],
      [2, "c2", "ASSEMBLY_MIXED"],
    ]);
    // Sets without any assembly are not part sets; rotation variants are not parts.
    const loose = snapshot([
      { name: "car.body", item: part("a") },
      { name: "car.body.doorL", item: part("b") },
      { name: "car.body.2", item: part("c", "x") },
    ]);
    expect(assemblyProblems([])).toEqual([]);
    expect(exportSkinPack(loose)).toHaveProperty("files");
  });

  test("skin pack: a cell that is not a picture is refused", () => {
    const output = exportSkinPack(snapshot([{ name: "x", item: item("a", "audio", {}, "audio/wav") }]));
    expect(output).toMatchObject({ problems: [{ slot_index: 0, cell_id: "c0", code: "NOT_A_SKIN" }] });
  });

  test("audio pack: <slot>.wav as the canonical file; non-canonical items are refused", () => {
    const wav = (id: string, canonical: boolean) =>
      item(id, "audio", { canonical, type: "SFX", duration_ms: 500, loudness_lufs: -16, loopable: false }, "audio/wav");
    const { files, pack } = packOf(exportAudioPack(snapshot([{ name: "sfx.pop", item: wav("pop", true) }])));
    expect(files.map((f) => f.name)).toEqual(["pack.json", "sfx.pop.wav"]);
    expect(pack.files[0]).toMatchObject({
      slot: "sfx.pop",
      path: "sfx.pop.wav",
      attributes: { type: "SFX", duration_ms: 500, loopable: false },
    });
    const refused = exportAudioPack(snapshot([{ name: "sfx.raw", item: wav("raw", false) }]));
    expect(refused).toMatchObject({ problems: [{ code: "NOT_CANONICAL" }] });
  });
});
