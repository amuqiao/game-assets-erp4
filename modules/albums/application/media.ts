// What the platform reads from an item's file for delivery (ADR-0044 §5): the `sample_frames` of a WAV, from its header
// (never an item attribute). A file whose header cannot be read has none (null): the product's mapping then reports it
// as a problem located to the cell, instead of the export failing without saying where. Content is addressed by its
// digest, so what was read once is remembered.
import type { ItemMedia } from "@erp4/sdk";
import { AudioError, readAudioHeader } from "@erp4/sdk/audio";

const WAV = "audio/wav";
/** Remembered readings (digest → frames or null); the oldest half goes when the table is full. */
const SEEN = new Map<string, number | null>();
const SEEN_MAX = 10_000;

function remember(sha256: string, frames: number | null): void {
  if (SEEN.size >= SEEN_MAX) for (const key of [...SEEN.keys()].slice(0, SEEN_MAX / 2)) SEEN.delete(key);
  SEEN.set(sha256, frames);
}

/** Whether the file's bytes are needed to tell its media facts (only a WAV has any now). */
export const readsMedia = (mediaType: string): boolean => mediaType === WAV;

/** The remembered reading of a file, or undefined when it was not read yet. */
export const knownMedia = (sha256: string, mediaType: string): ItemMedia | undefined => {
  if (!readsMedia(mediaType)) return { sample_frames: null };
  const frames = SEEN.get(sha256);
  return frames === undefined ? undefined : { sample_frames: frames };
};

/** Reads the media facts from the file's bytes. */
export function mediaOf(sha256: string, mediaType: string, bytes: Uint8Array): ItemMedia {
  if (!readsMedia(mediaType)) return { sample_frames: null };
  const known = SEEN.get(sha256);
  if (known !== undefined) return { sample_frames: known };
  let frames: number | null = null;
  try {
    frames = readAudioHeader(bytes).sample_frames;
  } catch (error) {
    if (!(error instanceof AudioError)) throw error;
  }
  remember(sha256, frames);
  return { sample_frames: frames };
}
