import { reportProblems } from "@erp4/sdk";
import { expect, test } from "vitest";
import { artwork } from "../../../module.ts";
import { readArtworkPng } from "../../../src/server/art/artwork-file.ts";
import { MOTIFS } from "../../../src/server/art/chains/icon/draw.ts";
import { artIcon } from "../../../src/server/art/chains/icon/index.ts";
import { admitLevel } from "../../../src/server/make/admit.ts";
import { EMPTY_CELL } from "../../../src/shared/core/palette.ts";
import { SIZE_PRESETS, specPreset } from "../../../src/shared/index.ts";
import { runLeaf } from "../support/jobs.ts";

for (const motif of Object.keys(MOTIFS))
  test.each(SIZE_PRESETS)(motif + " on $key keeps the silhouette and passes level preflight", async (size) => {
    for (const seed of [8, 9]) {
      const { items } = await runLeaf(artIcon, { size: size.key, motif, seed });
      const item = items[0];
      if (!item) throw Error("missing icon");
      expect(reportProblems(item.report?.bytes ?? new Uint8Array())).toEqual([]);
      expect(item.attributes).toMatchObject({ size: size.key, transparent: true, chain: "art_icon" });
      expect(artwork.validate_content?.(item.content.bytes, item.attributes)).toEqual([]);
      const raw = readArtworkPng(item.content.bytes);
      if ("problems" in raw) throw Error(raw.problems.join(","));
      expect(raw.grid.rows.join("")).toContain(EMPTY_CELL);
      expect(admitLevel(item.content.bytes, specPreset("starter"), BigInt(seed), "none")).toMatchObject({ ok: true });
    }
  });
