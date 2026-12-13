// Request schemas of the images routes (ADR-0040 §2.4). Whether a model belongs to the provider and whether the
// provider is configured are the use case's to judge (422), not zod's (400).
import { arrayParam, clientHeaders, pageParams } from "@erp4/platform";
import { z } from "zod";
import { ImageProviderSchema } from "../contract/schemas.ts";

/** M1 filters; the order is fixed (newest first). */
export const EvidenceListQuery = z.strictObject({
  id: arrayParam(z.string()).optional(),
  job_id: arrayParam(z.string()).optional(),
  root_job_id: z.string().optional(),
  ...pageParams,
});

/** M4 body: the provider and its default model (one of `providers[].models`). */
export const ImageSettingsUpdate = z
  .strictObject({ provider: ImageProviderSchema, default_model: z.string().min(1) })
  .meta({ id: "ImageSettingsUpdate" });

/** M4: `If-Match` (the M3 `ETag`) is required by the use case (428 when missing). */
export const settingsHeaders = clientHeaders.extend({ "if-match": z.string().optional() });

/** Partial download (M2, ADR-0042 §12). */
export const rangeHeaders = z.looseObject({ range: z.string().optional(), "if-range": z.string().optional() });

/** The bytes of a download (M2). */
export const Binary = z.string().meta({ format: "binary" });
