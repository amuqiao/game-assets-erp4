// The images resources (ADR-0040 §1.6, §2.4, ADR-0019), defined once: the response schemas of M1 and M3 and the enum
// of providers. Declarations only: the OpenAPI document and request validation are generated from them.
import { z } from "zod";

/** Built-in provider adapters (ADR-0019 §2): `FAKE` is free and deterministic, for tests and development. */
export const IMAGE_PROVIDERS = ["OPENAI", "FAKE"] as const;
export type ImageProvider = (typeof IMAGE_PROVIDERS)[number];

export const ImageProviderSchema = z.enum(IMAGE_PROVIDERS).meta({ id: "ImageProvider" });

/** Evidence of one bought image (ADR-0019 §5): kept per the `evidence_retention_days` setting (for ever when unset) unless an item's report pins it; its bytes are M2. */
export const Evidence = z
  .strictObject({
    id: z.string(),
    job_id: z.string(),
    root_job_id: z.string(),
    media_type: z.string(),
    size_bytes: z.int().min(0),
    created_at: z.iso.datetime(),
    /** created_at + the module setting `evidence_retention_days`; null when evidence is kept for ever. */
    expires_at: z.iso.datetime().nullable(),
    /** An item's report references it: it does not expire until every such item is removed for good (ADR-0018 §4). */
    pinned: z.boolean(),
  })
  .meta({ id: "Evidence" });

/** One selectable model of a provider. */
export const ImageModel = z.strictObject({ id: z.string(), title: z.string() }).meta({ id: "ImageModel" });

/** A provider as the settings list it: `configured` = its key is present (the key itself is never returned). */
export const ImageProviderOption = z
  .strictObject({ id: ImageProviderSchema, title: z.string(), configured: z.boolean(), models: z.array(ImageModel) })
  .meta({ id: "ImageProviderOption" });

/**
 * The game's image provider setting (M3, with `ETag`): `provider` and `default_model` are null until set (revision 0);
 * `providers` are the read-only options.
 */
export const ImageSettings = z
  .strictObject({
    provider: ImageProviderSchema.nullable(),
    default_model: z.string().nullable(),
    revision: z.int().min(0),
    providers: z.array(ImageProviderOption),
  })
  .meta({ id: "ImageSettings" });
