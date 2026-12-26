import { createHash } from "node:crypto";
import { attachPngTrace } from "@erp4/sdk/png/trace";
import { artworkPng } from "../../../src/server/art/artwork-file.ts";
import { presetGrid } from "./presets.ts";
export function beadExample(changes: Record<string, unknown> = {}) {
  const content = artworkPng(presetGrid("s17x18"));
  const sha256 = createHash("sha256").update(content).digest("hex");
  const id = "12345678-1234-4234-8234-123456789abc";
  const board = { width: 17, height: 18 };
  const image = attachPngTrace(content, {
    format: "bead-output@1",
    source: { id, sha256 },
    sha256,
    revision: "rev1",
    digest: sha256,
    recipe: "exact-grid",
    engine: "test",
    frame: { x: 0, y: 0, ...board },
    board,
    settings: { fit: "cover", maxColors: 10, outline: 0 },
    ...changes,
  });
  return {
    type: "pixel_bus.art_bead_import",
    params: { image: Buffer.from(image).toString("base64") },
    inputs: {
      painting: [
        {
          item_id: id,
          product: "source_artwork",
          content,
          media_type: "image/png",
          attributes: { name: "小猫", ...board },
        },
      ],
    },
  };
}
