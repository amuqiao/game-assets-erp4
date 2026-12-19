// The check every received image passes before it becomes evidence (ADR-0019 §3): decoded with @erp4/sdk/png, which
// walks the chunks (signature, IHDR first, every CRC, order, bounded inflate) before decoding the pixels; a file it
// refuses is not a PNG for the module (IMAGE_CORRUPT), anything else it throws is a bug and escapes.
import { decodePng, PngError } from "@erp4/sdk/png";
import { IMAGE_MAX_DIMENSION } from "../domain/models.ts";

/** Width and height of a PNG that decodes, or null when `decodePng` refuses it. */
export function pngSize(bytes: Uint8Array): { readonly width: number; readonly height: number } | null {
  try {
    const { width, height } = decodePng(bytes, { max_dimension: IMAGE_MAX_DIMENSION });
    return { width, height };
  } catch (error) {
    if (error instanceof PngError) return null;
    throw error;
  }
}
