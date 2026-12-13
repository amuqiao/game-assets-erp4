// Public contract of the images module (pure declarations): its id, errors and resource schemas, and the service the
// host injects into modules that depend on `images` (production submits `images.generate` children and reads evidence
// through it, ADR-0012 §1). Implemented in M4 step 2A; production calls it from step 3.
import type { Tx } from "@erp4/platform";
import type { ImageProvider } from "./schemas.ts";

export const IMAGES_MODULE_ID = "images";

/** The platform Job type that buys one image (ADR-0019 §1). */
export const IMAGES_GENERATE_JOB_TYPE = "images.generate";

/**
 * 自定义生图（ADR-0019 §1）：公开的平台编排，按任意提示词买 1–4 张图、存为证据，不入库、不经游戏管线；调研与试验
 * 用，经 CLI `erp4 image generate` 提交并取回原图。
 */
export const IMAGES_CUSTOM_JOB_TYPE = "images.custom";

/** The platform Job type that scores one small image against text labels with a local model (ADR-0019 §16). */
export const IMAGES_MATCH_JOB_TYPE = "images.match";

/**
 * The provider request timeout (ADR-0019 §3): the SDK's `timeout`, the bound a worker waits for in-flight sends when it
 * stops, and the floor of PM2's `kill_timeout` for the worker (ecosystem.config.cjs, checked by a test).
 */
export const IMAGE_PROVIDER_TIMEOUT_MS = 180_000;

export { IMAGES_ERRORS, type ImagesErrorCode } from "./errors.ts";
export {
  Evidence,
  IMAGE_PROVIDERS,
  ImageModel,
  type ImageProvider,
  ImageProviderOption,
  ImageProviderSchema,
  ImageSettings,
} from "./schemas.ts";

/** The provider and model frozen into a root's basis at admission (ADR-0019 §1). */
export interface FrozenImageProvider {
  readonly provider: ImageProvider;
  readonly model: string;
}

/** The basis key of the provider and model frozen at the root's admission (`FrozenImageProvider`, ADR-0019 §1). */
export const IMAGE_PROVIDER_BASIS_KEY = "image_provider";

/**
 * The basis key of the references a root lets `images.generate` send (ADR-0042 §6): `[{ item_id, sha256 }]`, written
 * by the production or batch that bound them as inputs (a style's reference images), inherited by its children. A
 * reference outside it is refused at the child's admission.
 */
export const IMAGE_REFERENCES_BASIS_KEY = "image_references";
/** The only media type the reference channel sends (the OpenAI adapter uploads references as PNG files). */
export const IMAGE_REFERENCE_MEDIA_TYPE = "image/png";

/** A reference `images.generate` may send: an input item's content, by digest. */
export interface ImageReferenceGrant {
  readonly item_id: string;
  readonly sha256: string;
}

/** What one image request needs of the frozen model (ADR-0042 §6). */
export interface ImageModelNeeds {
  readonly references: number;
  readonly transparent: boolean;
}

/** Evidence as another module reads it inside a Job (`ctx.readEvidence`, ADR-0018 §2). */
export interface EvidenceContent {
  readonly id: string;
  readonly media_type: string;
  readonly content: Uint8Array;
}

export interface ImagesService {
  /**
   * The game's provider and default model, to freeze into the basis of a root whose call closure reaches
   * `images.generate` (ADR-0019 §1); throws AppError IMAGE_PROVIDER_NOT_SET when the game has none.
   */
  frozenProvider(tx: Tx, gameId: string): Promise<FrozenImageProvider>;
  /**
   * Refuses (AppError IMAGE_MODEL_UNSUPPORTED) what the frozen model cannot serve, at admission (ADR-0042 §6). The
   * frozen model always wins over `images.generate`'s `model?`, so the check is exact.
   */
  checkModel(frozen: FrozenImageProvider, needs: ImageModelNeeds): void;
  /**
   * Locks the evidence among `ids` FOR SHARE at Job admission (`x-ref IMAGE_EVIDENCE`), mutually exclusive with the cleanup's
   * FOR UPDATE (ADR-0018 §4), and returns the ids found (expired or unknown ones are left out: the caller reports them
   * as `REF_NOT_FOUND`).
   */
  lockEvidence(tx: Tx, gameId: string, ids: readonly string[]): Promise<readonly string[]>;
  /**
   * Pins the game's evidence among `ids` for `itemId`, whose stored report references it (ADR-0018 §4): pinned evidence
   * never expires. Locks the rows FOR SHARE (lock order: items, then evidence); returns the ids not found.
   */
  pinEvidence(tx: Tx, gameId: string, itemId: string, ids: readonly string[]): Promise<readonly string[]>;
  /** Deletes the pins of items removed for good (purge, development clear), in their transaction. */
  unpinItems(tx: Tx, itemIds: readonly string[]): Promise<void>;
  /** The evidence bytes; throws AppError EVIDENCE_EXPIRED when the row or its object is gone. */
  readEvidence(gameId: string, id: string): Promise<EvidenceContent>;
}
