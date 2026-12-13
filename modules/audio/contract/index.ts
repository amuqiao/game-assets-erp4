// Public contract of the audio module (pure declarations): its id, errors and resource schemas, and the service the host
// injects into modules that depend on `audio` (production submits `audio.generate` children and reads evidence through
// it, items pin and unpin report evidence, ADR-0012 §1, ADR-0042 §7).
import type { Tx } from "@erp4/platform";
import type { AudioOutputFormat, AudioProvider, AudioType } from "./schemas.ts";

export const AUDIO_MODULE_ID = "audio";

/** The platform Job type that buys one clip (ADR-0042 §7). */
export const AUDIO_GENERATE_JOB_TYPE = "audio.generate";

/** The public orchestrated Job that buys 1–4 clips for listening, evidence only (ADR-0042 §7, ADR-0038 §3). */
export const AUDIO_CUSTOM_JOB_TYPE = "audio.custom";

/**
 * The longest provider request timeout of any model in the dictionary (ADR-0019 §3 by analogy; each model's own is in
 * the dictionary): the bound a worker waits for in-flight sends when it stops, below PM2's `kill_timeout`.
 */
export const AUDIO_PROVIDER_TIMEOUT_MS = 300_000;

export { AUDIO_ERRORS, type AudioErrorCode } from "./errors.ts";
export { AUDIO_DURATION_MAX_MS, AUDIO_PROMPT_MAX, AudioGenerateParams, AudioGenerateResult } from "./params.ts";
export {
  AUDIO_OUTPUT_FORMATS,
  AUDIO_PROVIDERS,
  AUDIO_TYPES,
  AudioEvidence,
  AudioModel,
  AudioModelCapabilities,
  AudioModelInfo,
  type AudioOutputFormat,
  type AudioProvider,
  AudioProviderOption,
  AudioProviderSchema,
  AudioSettings,
  type AudioType,
  AudioTypeSchema,
  AudioTypeSetting,
} from "./schemas.ts";

/** One provider and model, as frozen. */
export interface FrozenAudioProvider {
  readonly provider: AudioProvider;
  readonly model: string;
}

/** The three pairs frozen into a root's basis at admission (it does not know its children's type yet); a pair may be empty. */
export interface FrozenAudio {
  readonly sfx: FrozenAudioProvider | null;
  readonly music: FrozenAudioProvider | null;
  readonly voice: FrozenAudioProvider | null;
}

/** The basis key of the frozen pairs (`FrozenAudio`). */
export const AUDIO_PROVIDER_BASIS_KEY = "audio_provider";

/**
 * What one clip request needs of the frozen model: the request's own parameters, with the prompt reduced to its length
 * and the image references to their number (ADR-0042 §7). Same shape as the SDK's `AudioModelNeeds`.
 */
export interface AudioModelNeeds {
  readonly type: AudioType;
  readonly prompt_length: number;
  readonly duration_ms?: number | undefined;
  readonly image_references?: number | undefined;
  readonly lyrics?: string | undefined;
  readonly instrumental?: boolean | undefined;
  readonly sections?:
    | readonly { readonly start_ms: number; readonly end_ms: number; readonly text: string }[]
    | undefined;
  readonly bpm?: number | undefined;
  readonly musical_key?: string | undefined;
  readonly vocals?: string | undefined;
  readonly speakers?: readonly { readonly name: string; readonly voice: string }[] | undefined;
  readonly style?: string | undefined;
  readonly output_format?: AudioOutputFormat | undefined;
}

/** Evidence as another module reads it inside a Job (`ctx.readEvidence`, ADR-0018 §2). */
export interface AudioEvidenceContent {
  readonly id: string;
  readonly media_type: string;
  readonly content: Uint8Array;
}

export interface AudioService {
  /**
   * The game's three pairs, to freeze into the basis of a root whose call closure reaches `audio.generate` (ADR-0042
   * §7); throws AppError AUDIO_PROVIDER_NOT_SET when the game has no audio setting, AUDIO_PROVIDER_NOT_CONFIGURED
   * when the account of a set pair is missing here. A pair may be empty (null).
   */
  frozenProviders(tx: Tx, gameId: string): Promise<FrozenAudio>;
  /**
   * Why the model frozen for the request's type cannot serve it, one line per problem (empty when it can); throws
   * AppError AUDIO_PROVIDER_NOT_SET when that type's pair is empty. Admission refuses with these (AUDIO_MODEL_UNSUPPORTED
   * / AUDIO_PROMPT_TOO_LONG); games ask first through `audioModelProblems`. `model` is the request's own override.
   */
  modelProblems(
    frozen: FrozenAudio,
    needs: AudioModelNeeds,
    model?: string,
  ): readonly { code: string; message: string }[];
  /**
   * Whether any frozen pair's model can take `references` image references (the root of a consumer of audio checks it
   * before the type of its children is known; `audio.generate` checks its own type exactly).
   */
  canTakeReferences(frozen: FrozenAudio, references: number): boolean;
  /**
   * Locks the audio evidence among `ids` FOR SHARE at Job admission (`x-ref AUDIO_EVIDENCE`), mutually exclusive with
   * the cleanup's FOR UPDATE (ADR-0018 §4), and returns the ids found (expired or unknown ones are left out: the
   * caller reports them as `REF_NOT_FOUND`).
   */
  lockEvidence(tx: Tx, gameId: string, ids: readonly string[]): Promise<readonly string[]>;
  /**
   * Pins the game's audio evidence among `ids` for `itemId`, whose stored report references it (ADR-0018 §4): pinned
   * evidence never expires. Locks the rows FOR SHARE (lock order: items, then evidence); returns the ids not found.
   */
  pinEvidence(tx: Tx, gameId: string, itemId: string, ids: readonly string[]): Promise<readonly string[]>;
  /** Deletes the pins of items removed for good (purge, development clear), in their transaction. */
  unpinItems(tx: Tx, itemIds: readonly string[]): Promise<void>;
  /** The evidence bytes; throws AppError EVIDENCE_EXPIRED when the row or its object is gone. */
  readEvidence(gameId: string, id: string): Promise<AudioEvidenceContent>;
}
