// The success transactions (ADR-0014 §4, §6; ADR-0015 §7; ADR-0025 §1). A production ranks its items by the chosen
// preference, creates them with their sources (the items service's lock order), registers them as the Job's outputs
// and judges `matched` with the frozen ladder; a batch registers its selection, leaving out items deleted since an
// entry produced them (`unavailable`); a ranking batch also ranks the selection with its preference and recommends the
// first `recommend` (ADR-0015 §7).
import type { OutputRef, SuccessOutput } from "@erp4/jobs";
import type { GradeLadderSnapshot } from "@erp4/mod-items";
import { AppError, type Tx } from "@erp4/platform";
import type { z } from "zod";
import type { BATCH_RESULT, PRODUCTION_RESULT } from "../contract/shapes.ts";
import { type RoleBinding, sourcesOf } from "../domain/inputs.ts";
import { type Preference, rank } from "../domain/ranking.ts";
import { splitAvailable } from "../domain/selection.ts";
import { GRADE_LADDER, type ProductionDeps } from "./ports.ts";
import type { StoredOutput } from "./store-output.ts";

export interface ProductionCommit {
  readonly job_id: string;
  readonly game_id: string;
  readonly product_id: string;
  readonly inputs: readonly RoleBinding[];
  readonly preference: Preference | undefined;
  readonly recommend: number;
  readonly target_grade: string | undefined;
  readonly basis: Readonly<Record<string, unknown>>;
  readonly stored: StoredOutput;
}

const itemRef = (id: string): OutputRef => ({ ref_kind: "ITEM", ref_id: id });

export async function commitProduction(
  tx: Tx,
  deps: ProductionDeps,
  commit: ProductionCommit,
): Promise<SuccessOutput<z.input<typeof PRODUCTION_RESULT>>> {
  const ranked = rank(
    commit.stored.items.map((item, index) => ({ index, attributes: item.attributes })),
    commit.preference,
    commit.recommend,
  );
  const recommended = new Set(ranked.filter((r) => r.recommended).map((r) => r.index));
  const sources = sourcesOf(commit.inputs);
  const ids = await deps.items.createItems(tx, {
    game_id: commit.game_id,
    product_id: commit.product_id,
    producer_job_id: commit.job_id,
    items: commit.stored.items.map((item, index) => ({
      ...(item.reference_only ? { reference_only: true as const } : {}),
      attributes: item.attributes,
      content: item.content,
      report: item.report,
      sources,
      recommended: recommended.has(index),
    })),
  });
  // Evidence the reports reference is pinned with the items (lock order: items, then evidence; ADR-0018 §4). The
  // producing Job holds it, so a missing piece means it was removed underneath: the output cannot be stored as is.
  for (const [index, item] of commit.stored.items.entries()) {
    const missing = [
      ...(await deps.images.pinEvidence(tx, commit.game_id, ids[index] as string, item.evidence)),
      ...(await deps.audio.pinEvidence(tx, commit.game_id, ids[index] as string, item.audio_evidence)),
    ];
    if (missing.length > 0)
      throw new AppError("EVIDENCE_EXPIRED", { detail: `报告引用的证据不存在：${missing.join("、")}` });
  }
  let matched: ReadonlyMap<string, boolean> | null = null;
  if (commit.target_grade !== undefined) {
    const snapshot = commit.basis[GRADE_LADDER] as GradeLadderSnapshot | undefined;
    if (snapshot === undefined) throw new Error(`Job ${commit.job_id} has a target grade but no frozen ladder`);
    const judged = await deps.items.matchGrade(tx, { snapshot, target_grade: commit.target_grade, item_ids: ids });
    matched = new Map(judged.map((m) => [m.item_id, m.matched]));
  }
  const items = ranked.map((r) => {
    const id = ids[r.index] as string;
    return { item_id: id, rank: r.rank, recommended: r.recommended, matched: matched?.get(id) ?? null };
  });
  return { result: { items }, outputs: items.map((i) => itemRef(i.item_id)) };
}

/** What a batch's orchestration hands to its success transaction. */
export interface BatchRun {
  readonly entries: z.input<typeof BATCH_RESULT>["entries"];
  /** The selection in order (plan order, then rank). */
  readonly selected: readonly string[];
}

/** A ranking batch's choice: the preference picked in its parameters and how many to recommend. */
export interface BatchRanking {
  readonly preference: Preference;
  readonly recommend: number;
}

export async function commitBatch(
  tx: Tx,
  deps: ProductionDeps,
  gameId: string,
  run: BatchRun,
  ranking: BatchRanking | null,
): Promise<SuccessOutput<z.input<typeof BATCH_RESULT>>> {
  if (ranking === null) {
    // Locked FOR SHARE like any input: a selected item cannot be deleted while it is being registered.
    const alive = new Set((await deps.items.lockAlive(tx, gameId, run.selected)).map((a) => a.id));
    const { available, unavailable } = splitAvailable(run.selected, alive);
    return {
      result: { entries: run.entries, selected: available, unavailable, recommended: [] },
      outputs: available.map(itemRef),
    };
  }
  // FOR NO KEY UPDATE straight away, in id order (as deletion locks): FOR SHARE first would upgrade and can dead-lock.
  const locked = await deps.items.lockForRanking(tx, gameId, run.selected);
  const attributes = new Map(locked.map((item) => [item.id, item.attributes]));
  const { available, unavailable } = splitAvailable(run.selected, new Set(attributes.keys()));
  const ranked = rank(
    available.map((id, index) => ({ index, attributes: attributes.get(id) as Readonly<Record<string, unknown>> })),
    ranking.preference,
    ranking.recommend,
  );
  const recommended = ranked.filter((r) => r.recommended).map((r) => available[r.index] as string);
  await deps.items.markRecommended(tx, gameId, recommended);
  return {
    result: { entries: run.entries, selected: available, unavailable, recommended },
    outputs: available.map(itemRef),
  };
}
