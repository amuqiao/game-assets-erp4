// The audio resources (ADR-0040 §2.4b, ADR-0042 §7), defined once: the response schemas of V1 and V3 and the enums of
// providers and kinds. Declarations only: the OpenAPI document and request validation are generated from them.
import { z } from "zod";

/** Built-in provider adapters (ADR-0042 §7): `FAKE` is free and deterministic, for tests and development. */
export const AUDIO_PROVIDERS = ["GEMINI", "FAKE"] as const;
export type AudioProvider = (typeof AUDIO_PROVIDERS)[number];

export const AudioProviderSchema = z.enum(AUDIO_PROVIDERS).meta({ id: "AudioProvider" });

/** What one `audio.generate` makes: a short effect or a piece of music (the two settings pairs follow it). */
export const AUDIO_KINDS = ["SFX", "MUSIC"] as const;
export type AudioKind = (typeof AUDIO_KINDS)[number];

export const AudioKindSchema = z.enum(AUDIO_KINDS).meta({ id: "AudioKind" });

/** Evidence of one bought clip (ADR-0042 §7): kept per the `evidence_retention_days` setting (for ever when unset) unless an item's report pins it; its bytes are V2. */
export const AudioEvidence = z
  .strictObject({
    id: z.string(),
    job_id: z.string(),
    root_job_id: z.string(),
    /** As the provider returned it (`audio/mpeg`, `audio/wav`, ...). */
    media_type: z.string(),
    size_bytes: z.int().min(0),
    created_at: z.iso.datetime(),
    /** created_at + the module setting `evidence_retention_days`; null when evidence is kept for ever. */
    expires_at: z.iso.datetime().nullable(),
    /** An item's report references it: it does not expire until every such item is removed for good (ADR-0018 §4). */
    pinned: z.boolean(),
  })
  .meta({ id: "AudioEvidence" });

/** One selectable model of a provider. */
export const AudioModel = z.strictObject({ id: z.string(), title: z.string() }).meta({ id: "AudioModel" });

/** A provider as the settings list it: `configured` = its key is present (the key itself is never returned). */
export const AudioProviderOption = z
  .strictObject({ id: AudioProviderSchema, title: z.string(), configured: z.boolean(), models: z.array(AudioModel) })
  .meta({ id: "AudioProviderOption" });

/** The provider and default model of one kind; both null until the game's setting is saved. */
export const AudioKindSetting = z
  .strictObject({ provider: AudioProviderSchema.nullable(), default_model: z.string().nullable() })
  .meta({ id: "AudioKindSetting" });

/**
 * The game's audio provider setting (V3, with `ETag`): one pair per kind, saved together (a root freezes both, since
 * it does not know the kind of its children yet); `revision` 0 until set; `providers` are the read-only options.
 */
export const AudioSettings = z
  .strictObject({
    sfx: AudioKindSetting,
    music: AudioKindSetting,
    revision: z.int().min(0),
    providers: z.array(AudioProviderOption),
  })
  .meta({ id: "AudioSettings" });
