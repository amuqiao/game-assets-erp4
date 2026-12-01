// The texts resources (ADR-0019 §12, ADR-0040 §1.6, §2.4a), defined once: the response schema of X1 / X2 and the enum of
// providers. Declarations only: the OpenAPI document and request validation are generated from them.
import { z } from "zod";

/** Built-in provider adapters (ADR-0019 §11): `FAKE` is free and deterministic, for tests and development. */
export const TEXT_PROVIDERS = ["OPENAI", "FAKE"] as const;
export type TextProvider = (typeof TEXT_PROVIDERS)[number];

export const TextProviderSchema = z.enum(TEXT_PROVIDERS).meta({ id: "TextProvider" });

/** One selectable model of a provider. */
export const TextModel = z.strictObject({ id: z.string(), title: z.string() }).meta({ id: "TextModel" });

/** A provider as the settings list it: `configured` = its key is present (the key itself is never returned). */
export const TextProviderOption = z
  .strictObject({ id: TextProviderSchema, title: z.string(), configured: z.boolean(), models: z.array(TextModel) })
  .meta({ id: "TextProviderOption" });

/**
 * The game's text provider setting (X1, with `ETag`): `provider` and `default_model` are null until set (revision 0);
 * `providers` are the read-only options. Same shape as `ImageSettings`.
 */
export const TextSettings = z
  .strictObject({
    provider: TextProviderSchema.nullable(),
    default_model: z.string().nullable(),
    revision: z.int().min(0),
    providers: z.array(TextProviderOption),
  })
  .meta({ id: "TextSettings" });
