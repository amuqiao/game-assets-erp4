// The audio resources (ADR-0040 §2.4b, ADR-0042 §7), defined once: the response schemas of V1 and V3 and the enums of
// providers and kinds. Declarations only: the OpenAPI document and request validation are generated from them.
import { z } from "zod";

/** Built-in provider adapters (ADR-0042 §7): `FAKE` is free and deterministic, for tests and development. */
export const AUDIO_PROVIDERS = ["GEMINI", "FAKE"] as const;
export type AudioProvider = (typeof AUDIO_PROVIDERS)[number];

export const AudioProviderSchema = z.enum(AUDIO_PROVIDERS).meta({ id: "AudioProvider" });

/** What one `audio.generate` makes: the engine's audio buses (ADR-0042 §1); the three settings pairs follow it. */
export const AUDIO_TYPES = ["SFX", "MUSIC", "VOICE"] as const;
export type AudioType = (typeof AUDIO_TYPES)[number];

export const AudioTypeSchema = z.enum(AUDIO_TYPES).meta({ id: "AudioType" });

/** What a model returns or is asked for as a file. */
export const AUDIO_OUTPUT_FORMATS = ["MP3", "WAV"] as const;
export type AudioOutputFormat = (typeof AUDIO_OUTPUT_FORMATS)[number];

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

/**
 * What a model can serve (ADR-0042 §7), the projection of the capability dictionary the generation form renders by: a
 * request outside it is refused at admission, never degraded silently.
 */
export const AudioModelCapabilities = z
  .strictObject({
    /** The types it serves. */
    types: z.array(AudioTypeSchema),
    /** Most image references (0: none). */
    max_image_references: z.int().min(0),
    /** The longest clip a request may ask for; null: the length follows the text and cannot be asked for. */
    max_duration_ms: z.int().min(1).nullable(),
    /** The model always returns exactly `max_duration_ms` (the product cuts it afterwards). */
    fixed_duration: z.boolean(),
    output_formats: z.array(z.enum(AUDIO_OUTPUT_FORMATS)),
    /** Lyrics, `instrumental` and `vocals`. */
    lyrics: z.boolean(),
    /** Timed `sections`. */
    sections: z.boolean(),
    /** `bpm` and `musical_key`. */
    tempo_and_key: z.boolean(),
    /** A speaking `style` direction. */
    style: z.boolean(),
    /** Most speakers (0: the model does not speak). */
    max_speakers: z.int().min(0),
    /** The voices a speaker may use. */
    voices: z.array(z.string()),
    max_prompt_chars: z.int().min(1),
  })
  .meta({ id: "AudioModelCapabilities" });

/** One selectable model of a provider. */
export const AudioModel = z.strictObject({ id: z.string(), title: z.string() }).meta({ id: "AudioModel" });

/** A model with its capabilities (the read-only `models` of the settings). */
export const AudioModelInfo = z
  .strictObject({ id: z.string(), title: z.string(), capabilities: AudioModelCapabilities })
  .meta({ id: "AudioModelInfo" });

/** A provider as the settings list it: `configured` = its key is present (the key itself is never returned). */
export const AudioProviderOption = z
  .strictObject({ id: AudioProviderSchema, title: z.string(), configured: z.boolean(), models: z.array(AudioModel) })
  .meta({ id: "AudioProviderOption" });

/** The provider and default model of one type; both null while that pair is not set. */
export const AudioTypeSetting = z
  .strictObject({ provider: AudioProviderSchema.nullable(), default_model: z.string().nullable() })
  .meta({ id: "AudioTypeSetting" });

/**
 * The game's audio provider setting (V3, with `ETag`): one pair per type, saved together (a root freezes all three,
 * since it does not know the type of its children yet; a pair may be empty); `revision` 0 until set; `providers` and
 * `models` are the read-only options.
 */
export const AudioSettings = z
  .strictObject({
    sfx: AudioTypeSetting,
    music: AudioTypeSetting,
    voice: AudioTypeSetting,
    revision: z.int().min(0),
    providers: z.array(AudioProviderOption),
    models: z.array(AudioModelInfo),
  })
  .meta({ id: "AudioSettings" });
