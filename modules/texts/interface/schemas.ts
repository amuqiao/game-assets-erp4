// Request schemas of the texts routes (ADR-0019 §12). Whether a model belongs to the provider and whether the provider
// is configured are the use case's to judge (422), not zod's (400).
import { clientHeaders } from "@erp4/platform";
import { z } from "zod";
import { TextProviderSchema } from "../contract/schemas.ts";

/** X2 body: the provider and its default model (one of `providers[].models`). */
export const TextSettingsUpdate = z
  .strictObject({ provider: TextProviderSchema, default_model: z.string().min(1) })
  .meta({ id: "TextSettingsUpdate" });

/** X2: `If-Match` (the X1 `ETag`) is required by the use case (428 when missing). */
export const settingsHeaders = clientHeaders.extend({ "if-match": z.string().optional() });
