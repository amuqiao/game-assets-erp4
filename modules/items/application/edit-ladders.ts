// Editing grade ladders (L1, L3, L4, L5; ADR-0023 §4 「运行时编辑」, M5 2C): saving and going back to the code default
// lock the ladder row FOR UPDATE, check the GRADE_* rules, write the snapshot and the tombstones and regrade every
// item of the product (deleted ones too) in the same transaction; the preview runs the same compiler without writing.
// The ETag covers the snapshot and the code default's digest.
import type { ActionState, Page, Tx } from "@erp4/platform";
import type { Condition, ItemSummary } from "../contract/index.ts";
import { type ItemsDeps, notImplemented } from "./deps.ts";

/** A grade as the API shows and takes it: OR across `groups`, AND within one. */
export interface GradeView {
  readonly id: string;
  readonly title: string;
  readonly groups: Condition[][];
}

/** A ladder as L1–L4 answer it (the `GradeLadder` representation). */
export interface LadderView {
  readonly product_id: string;
  readonly source: "CODE" | "RUNTIME" | "NONE";
  readonly revision: number;
  readonly grades: GradeView[];
  readonly code_default: GradeView[] | null;
  readonly tombstones: string[];
  readonly updated_at: string | null;
  readonly actions: { readonly save: ActionState; readonly reset: ActionState };
}

/** A ladder and its entity tag. */
export interface LadderHead {
  readonly view: LadderView;
  readonly etag: string;
}

export interface LadderListQuery {
  readonly product_id?: readonly string[] | undefined;
  readonly source?: readonly ("CODE" | "RUNTIME" | "NONE")[] | undefined;
  readonly page: number;
  readonly page_size: number;
}

export interface LadderPreviewRequest {
  readonly grades: readonly GradeView[];
  readonly sample_limit: number;
}

interface BeforeAfter {
  readonly before_count: number;
  readonly after_count: number;
}

export interface LadderPreview {
  readonly grades: (BeforeAfter & { readonly id: string })[];
  readonly ungraded: BeforeAfter;
  readonly changed_samples: { readonly item: ItemSummary; readonly before: string; readonly after: string }[];
}

export async function listLadders(
  _tx: Tx,
  _deps: ItemsDeps,
  _gameId: string,
  _query: LadderListQuery,
): Promise<Page<LadderView>> {
  return notImplemented("2C");
}

export async function saveLadder(
  _tx: Tx,
  _deps: ItemsDeps,
  _gameId: string,
  _productId: string,
  _input: { readonly ifMatch: string | undefined; readonly grades: readonly GradeView[] },
): Promise<LadderHead> {
  return notImplemented("2C");
}

export async function resetLadder(
  _tx: Tx,
  _deps: ItemsDeps,
  _gameId: string,
  _productId: string,
  _ifMatch: string | undefined,
): Promise<LadderHead> {
  return notImplemented("2C");
}

export async function previewLadder(
  _tx: Tx,
  _deps: ItemsDeps,
  _gameId: string,
  _productId: string,
  _request: LadderPreviewRequest,
): Promise<LadderPreview> {
  return notImplemented("2C");
}
