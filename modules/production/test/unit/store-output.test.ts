// The report of a produced item is checked against ReportDocument before anything is registered or written (ADR-0023 §2).
import { AppError } from "@erp4/platform";
import { defineProduct, type ProductionOutput, REPORT_MEDIA_TYPE } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { commitProduction } from "../../application/commit.ts";
import type { ProductionDeps } from "../../application/ports.ts";
import { storeOutput } from "../../application/store-output.ts";

const product = defineProduct({
  id: "card",
  title: "卡",
  attributes: [{ name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN" }],
  title_attribute: "name",
  media: { content: ["application/json"], report: [REPORT_MEDIA_TYPE] },
  sources: [],
});

const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const output = (report: unknown): ProductionOutput => ({
  items: [
    {
      attributes: { name: "a" },
      content: { bytes: bytes({}), media_type: "application/json" },
      report: { bytes: bytes(report), media_type: REPORT_MEDIA_TYPE },
    },
  ],
});

describe("storeOutput report check", () => {
  test("an invalid report fails the output with the field path, before any write", async () => {
    const deps = {} as ProductionDeps; // touched only after the check passes
    const bad = output({ blocks: [{ kind: "LIST", entries: [1] }] });
    const error = await storeOutput(deps, product, 10, 1024, bad).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ code: "PRODUCTION_OUTPUT_INVALID" });
    expect((error as AppError).detail).toContain("第 1 件报告：blocks.0.entries.0");
  });
});

describe("evidence a report references (ADR-0018 §4)", () => {
  const images = (...ids: string[]) => ({
    blocks: [
      {
        kind: "IMAGES",
        images: ids.map((id) => ({ label: id, source: { kind: "EVIDENCE", evidence_id: id } })),
      },
    ],
  });
  const deps = (missing: readonly string[] = []) => {
    const pinned: { item: string; ids: readonly string[] }[] = [];
    const pinnedAudio: { item: string; ids: readonly string[] }[] = [];
    const value = {
      database: { transaction: async (work: (tx: never) => Promise<unknown>) => work({} as never) },
      items: {
        registerBlob: async () => undefined,
        putBlob: async (_b: Uint8Array, media_type: string) => ({ sha256: "0".repeat(64), size_bytes: 1, media_type }),
        createItems: async () => ["item-1"],
      },
      images: {
        pinEvidence: async (_tx: unknown, _game: string, item: string, ids: readonly string[]) => {
          pinned.push({ item, ids });
          return ids.filter((id) => missing.includes(id));
        },
      },
      audio: {
        pinEvidence: async (_tx: unknown, _game: string, item: string, ids: readonly string[]) => {
          pinnedAudio.push({ item, ids });
          return ids.filter((id) => missing.includes(id));
        },
      },
    } as unknown as ProductionDeps;
    return { value, pinned, pinnedAudio };
  };
  const commit = (d: ProductionDeps, stored: Awaited<ReturnType<typeof storeOutput>>) =>
    commitProduction({} as never, d, {
      job_id: "job-1",
      game_id: "g",
      product_id: "card",
      inputs: [],
      preference: undefined,
      recommend: 1,
      target_grade: undefined,
      basis: {},
      stored,
    });

  test("the success transaction pins each item's referenced evidence once", async () => {
    const d = deps();
    const stored = await storeOutput(d.value, product, 10, 1024, output(images("e1", "e2", "e1")));
    expect(stored.items[0]?.evidence).toEqual(["e1", "e2"]);
    await commit(d.value, stored);
    expect(d.pinned).toEqual([{ item: "item-1", ids: ["e1", "e2"] }]);
  });

  test("audio evidence of AUDIO blocks is collected apart and pinned through the audio service", async () => {
    const d = deps();
    const audio = {
      blocks: [
        {
          kind: "AUDIO",
          clips: ["a1", "a2", "a1"].map((id) => ({ label: id, source: { kind: "AUDIO_EVIDENCE", evidence_id: id } })),
        },
        ...images("e1").blocks,
      ],
    };
    const stored = await storeOutput(d.value, product, 10, 1024, output(audio));
    expect(stored.items[0]).toMatchObject({ evidence: ["e1"], audio_evidence: ["a1", "a2"] });
    await commit(d.value, stored);
    expect(d.pinned).toEqual([{ item: "item-1", ids: ["e1"] }]);
    expect(d.pinnedAudio).toEqual([{ item: "item-1", ids: ["a1", "a2"] }]);
  });

  test("audio evidence removed underneath fails the commit with EVIDENCE_EXPIRED naming it", async () => {
    const d = deps(["a2"]);
    const audio = {
      blocks: [
        {
          kind: "AUDIO",
          clips: ["a1", "a2"].map((id) => ({ label: id, source: { kind: "AUDIO_EVIDENCE", evidence_id: id } })),
        },
      ],
    };
    const stored = await storeOutput(d.value, product, 10, 1024, output(audio));
    const error = await commit(d.value, stored).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "EVIDENCE_EXPIRED" });
    expect((error as AppError).detail).toContain("a2");
  });

  test("evidence removed underneath fails the commit with EVIDENCE_EXPIRED naming it", async () => {
    const d = deps(["e2"]);
    const stored = await storeOutput(d.value, product, 10, 1024, output(images("e1", "e2")));
    const error = await commit(d.value, stored).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "EVIDENCE_EXPIRED" });
    expect((error as AppError).detail).toContain("e2");
  });
});

describe("size and MEASURED attributes (ADR-0042 §1, §7)", () => {
  const strip = defineProduct({
    id: "strip",
    title: "条",
    attributes: [
      { name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN" },
      { name: "length", title: "长度", type: "INTEGER", required: true, source: "MEASURED" },
    ],
    title_attribute: "name",
    media: { content: ["text/plain"] },
    measure_content: (content) => ({ length: content.byteLength }),
  });
  const made = (attributes: ProductionOutput["items"][number]["attributes"], size: number): ProductionOutput => ({
    items: [{ attributes, content: { bytes: new Uint8Array(size), media_type: "text/plain" } }],
  });
  const deps = {
    database: { transaction: async (work: (tx: never) => Promise<unknown>) => work({} as never) },
    items: {
      registerBlob: async () => undefined,
      putBlob: async (_b: Uint8Array, media_type: string) => ({ sha256: "0".repeat(64), size_bytes: 1, media_type }),
    },
  } as unknown as ProductionDeps;

  test("the server reads the MEASURED attributes; the game may not give them", async () => {
    const stored = await storeOutput(deps, strip, 1, 16, made({ name: "a" }, 5));
    expect(stored.items[0]?.attributes).toEqual({ name: "a", length: 5 });
    await expect(storeOutput(deps, strip, 1, 16, made({ name: "a", length: 5 }, 5))).rejects.toMatchObject({
      code: "PRODUCTION_OUTPUT_INVALID",
    });
  });

  test("content over the product's limit is refused before anything is written", async () => {
    await expect(storeOutput({} as ProductionDeps, strip, 1, 4, made({ name: "a" }, 5))).rejects.toMatchObject({
      code: "PRODUCTION_OUTPUT_INVALID",
    });
  });
});
