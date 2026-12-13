// Public contract of the audio module (pure declarations): its id, errors and resource schemas, and the service the host
// injects into modules that depend on `audio` (production submits `audio.generate` children and reads evidence through
// it, items pin and unpin report evidence, ADR-0012 §1, ADR-0042 §7).
import type { Tx } from "@erp4/platform";
import type { AudioKind, AudioProvider } from "./schemas.ts";

export const AUDIO_MODULE_ID = "audio";

/** The platform Job type that buys one clip (ADR-0042 §7). */
export const AUDIO_GENERATE_JOB_TYPE = "audio.generate";

/**
 * The provider request timeout (ADR-0019 §3 by analogy): the SDK's `timeout` and the bound a worker waits for in-flight
 * sends when it stops. Equal to the image one, so one drain budget covers both (PM2's `kill_timeout`).
 */
export const AUDIO_PROVIDER_TIMEOUT_MS = 180_000;

export { AUDIO_ERRORS, type AudioErrorCode } from "./errors.ts";
export {
  AUDIO_KINDS,
  AUDIO_PROVIDERS,
  AudioEvidence,
  type AudioKind,
  AudioKindSchema,
  AudioKindSetting,
  AudioModel,
  type AudioProvider,
  AudioProviderOption,
  AudioProviderSchema,
  AudioSettings,
} from "./schemas.ts";

/** One provider and model, as frozen. */
export interface FrozenAudioProvider {
  readonly provider: AudioProvider;
  readonly model: string;
}

/** The two pairs frozen into a root's basis at admission (it does not know its children's kind yet). */
export interface FrozenAudio {
  readonly sfx: FrozenAudioProvider;
  readonly music: FrozenAudioProvider;
}

/** The basis key of the frozen pairs (`FrozenAudio`). */
export const AUDIO_PROVIDER_BASIS_KEY = "audio_provider";

/** What one clip request needs of the frozen model (ADR-0042 §7). */
export interface AudioModelNeeds {
  readonly kind: AudioKind;
  readonly duration_ms: number;
  readonly prompt_length: number;
}

/** Evidence as another module reads it inside a Job (`ctx.readEvidence`, ADR-0018 §2). */
export interface AudioEvidenceContent {
  readonly id: string;
  readonly media_type: string;
  readonly content: Uint8Array;
}

export interface AudioService {
  /**
   * The game's two pairs, to freeze into the basis of a root whose call closure reaches `audio.generate` (ADR-0042
   * §7); throws AppError AUDIO_PROVIDER_NOT_SET when the game has none, AUDIO_PROVIDER_NOT_CONFIGURED when an account
   * is missing here.
   */
  frozenProviders(tx: Tx, gameId: string): Promise<FrozenAudio>;
  /**
   * Refuses (AppError AUDIO_MODEL_UNSUPPORTED / AUDIO_PROMPT_TOO_LONG) what the frozen model of the request's kind
   * cannot serve, at admission. The frozen model always wins over `audio.generate`'s `model?`, so the check is exact.
   */
  checkModel(frozen: FrozenAudio, needs: AudioModelNeeds): void;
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
