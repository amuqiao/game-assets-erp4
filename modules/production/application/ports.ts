// What the production use cases need: the items, images and audio services (through their contracts), transactions and the
// frozen registry.

import type { AudioService } from "@erp4/mod-audio";
import type { GamesService } from "@erp4/mod-games";
import type { ImagesService } from "@erp4/mod-images";
import type { ItemsService } from "@erp4/mod-items";
import type { Database, FrozenRegistry } from "@erp4/platform";
import type { ImageInspector } from "../domain/image-labels.ts";

export type ItemsPort = Pick<
  ItemsService,
  | "saveBake"
  | "saveRender"
  | "rendersByIds"
  | "createItems"
  | "registerBlob"
  | "putBlob"
  | "lockAlive"
  | "requireApproved"
  | "lockForRanking"
  | "markRecommended"
  | "facts"
  | "readBlob"
  | "gradeLadderSnapshot"
  | "matchGrade"
  | "contentMaxBytes"
  | "directSources"
>;

/** Evidence as game Jobs bind and read it (ADR-0018 §2, ADR-0019 §5). */
export type ImagesPort = Pick<
  ImagesService,
  "lockEvidence" | "readEvidence" | "pinEvidence" | "frozenProvider" | "checkModel"
>;

/** Audio evidence as game Jobs bind, read and pin it (ADR-0018 §4, ADR-0042 §7). */
export type AudioPort = Pick<
  AudioService,
  "lockEvidence" | "readEvidence" | "pinEvidence" | "modelProblems" | "canTakeReferences" | "frozenProviders"
>;

export interface RenderExecutor {
  readonly imageId: string;
  run(imageId: string, model: Uint8Array, recipe: Uint8Array, signal: AbortSignal): Promise<Uint8Array>;
}

/** 部署的执行器。除执行外还能读取镜像标签，供受理与配置检查核对建模源码摘要。 */
export interface BlenderExecutor extends RenderExecutor {
  inspect: ImageInspector;
}

export interface ProductionDeps {
  readonly blender?: BlenderExecutor;
  readonly bake?: BlenderExecutor;
  /** 成套制作按封存源码精确选择执行镜像。 */
  readonly builders?: ReadonlyMap<string, BlenderExecutor>;
  readonly items: ItemsPort;
  readonly images: ImagesPort;
  readonly audio: AudioPort;
  readonly database: Pick<Database, "transaction">;
  readonly registry: FrozenRegistry;
  /** The frozen check of products (ADR-0043 §4). */
  readonly games: Pick<GamesService, "lockProducts">;
}

/** The basis key of the frozen ladder of the target grade's product (ADR-0023, ADR-0025 §1). */
export const GRADE_LADDER = "grade_ladder";
/** The basis key of a batch's frozen plan: each entry's parsed parameters (ADR-0015 §7). */
export const BATCH_PLAN = "batch_plan";
