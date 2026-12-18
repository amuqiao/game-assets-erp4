// 模型拥有的持久出图记录，通过 items 合同供生产和导出使用。
import type { BlobRef, Tx } from "@erp4/platform";
import type { RenderRecipeContent } from "@erp4/sdk";

export interface ModelRender {
  readonly id: string;
  readonly model_id: string;
  readonly name: string;
  readonly recipe: RenderRecipeContent;
  readonly model_sha256: string;
  readonly image_id: string;
  readonly content: BlobRef;
  readonly created_at: string;
}
export interface RenderPreset {
  readonly name: string;
  readonly recipe: RenderRecipeContent;
}
export interface ModelRenderStore {
  rendersByIds(tx: Tx, gameId: string, ids: readonly string[]): Promise<readonly ModelRender[]>;
  modelRenders(
    tx: Tx,
    gameId: string,
    modelId: string,
    page: number,
    size: number,
  ): Promise<{ items: ModelRender[]; total: number; cover_id: string | null }>;
  renderCovers(tx: Tx, gameId: string, modelIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
  insertRender(tx: Tx, gameId: string, render: ModelRender): Promise<void>;
  setRenderCover(tx: Tx, gameId: string, modelId: string, renderId: string | null): Promise<void>;
  renderDigests(tx: Tx, modelIds: readonly string[]): Promise<string[]>;
  renderPresets(tx: Tx, gameId: string, lock: boolean): Promise<{ presets: RenderPreset[]; revision: number }>;
  replaceRenderPresets(tx: Tx, gameId: string, presets: readonly RenderPreset[], revision: number): Promise<void>;
}
