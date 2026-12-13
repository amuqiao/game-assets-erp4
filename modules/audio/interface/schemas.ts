// Request schemas of the audio routes (ADR-0040 §2.4b). Whether a model belongs to the provider and whether the
// provider is configured are the use case's to judge (422), not zod's (400).
import { arrayParam, clientHeaders, pageParams } from "@erp4/platform";
import { z } from "zod";
import { AudioProviderSchema } from "../contract/schemas.ts";

/** V1 filters; the order is fixed (newest first). */
export const EvidenceListQuery = z.strictObject({
  id: arrayParam(z.string()).optional(),
  job_id: arrayParam(z.string()).optional(),
  root_job_id: z.string().optional(),
  ...pageParams,
});

const TypeUpdate = z.strictObject({
  provider: AudioProviderSchema.nullable(),
  default_model: z.string().min(1).nullable(),
});

/**
 * V4 body: the provider and default model of each type (one of `providers[].models`), saved together; a pair is both null
 * to leave that type unset.
 */
export const AudioSettingsUpdate = z
  .strictObject({ sfx: TypeUpdate, music: TypeUpdate, voice: TypeUpdate })
  .meta({ id: "AudioSettingsUpdate" });

/** V4: `If-Match` (the V3 `ETag`) is required by the use case (428 when missing). */
export const settingsHeaders = clientHeaders.extend({ "if-match": z.string().optional() });

/** The bytes of a download (V2). */
export const Binary = z.string().meta({ format: "binary" });

/** Partial download (V2, ADR-0042 §12). */
export const rangeHeaders = z.looseObject({ range: z.string().optional(), "if-range": z.string().optional() });
