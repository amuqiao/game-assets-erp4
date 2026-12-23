// 模型拥有的持久出图记录，通过 items 合同供生产和导出使用。
import type { BlobRef, Tx } from "@erp4/platform";
import type { RenderRecipeContent } from "@erp4/sdk";
import { z } from "zod";

export const BakeRecipe = z.strictObject({
  purpose: z.literal("BAKE"),
  builder_id: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
  version: z.int().positive(),
  source_sha256: z.string().regex(/^[a-f0-9]{64}$/),
  operation: z
    .string()
    .regex(/^[A-Z][A-Z0-9_]{0,49}$/)
    .refine((op) => op !== "BUILD"),
  pixel_width: z.int().min(1).max(4096),
  pixel_height: z.int().min(1).max(4096),
  original_item_id: z.uuid().optional(),
  delivery: z.record(z.string(), z.unknown()).optional(),
});
export interface ModelRender {
  readonly id: string;
  readonly model_id: string;
  readonly name: string;
  readonly recipe: RenderRecipeContent | z.output<typeof BakeRecipe>;
  readonly model_sha256: string;
  readonly image_id: string;
  readonly content: BlobRef;
  readonly created_at: string;
}
export type PreparedBake = Omit<ModelRender, "id" | "created_at" | "recipe"> & { recipe: z.output<typeof BakeRecipe> };
export interface RenderPreset {
  readonly name: string;
  readonly recipe: RenderRecipeContent;
}
export interface ModelRenderStore {
  findBake(tx: Tx, gameId: string, render: Omit<ModelRender, "id" | "created_at">): Promise<ModelRender | undefined>;
  rendersByIds(tx: Tx, gameId: string, ids: readonly string[]): Promise<readonly ModelRender[]>;
  modelRenders(
    tx: Tx,
    gameId: string,
    modelId: string,
    page: number,
    size: number,
  ): Promise<{ items: ModelRender[]; total: number; cover_id: string | null }>;
  renderCovers(
    tx: Tx,
    gameId: string,
    modelIds: readonly string[],
    mode?: "MANUAL" | "THUMBNAIL",
  ): Promise<ReadonlyMap<string, string>>;
  insertRender(tx: Tx, gameId: string, render: ModelRender): Promise<void>;
  setRenderCover(tx: Tx, gameId: string, modelId: string, renderId: string | null): Promise<void>;
  renderDigests(tx: Tx, modelIds: readonly string[]): Promise<string[]>;
  renderPresets(tx: Tx, gameId: string, lock: boolean): Promise<{ presets: RenderPreset[]; revision: number }>;
  replaceRenderPresets(tx: Tx, gameId: string, presets: readonly RenderPreset[], revision: number): Promise<void>;
}
