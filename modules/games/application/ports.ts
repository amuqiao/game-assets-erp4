// Ports of the games module: the registration repository and the Job type catalog the engine was built with.
import type { AnyJobType } from "@erp4/jobs";
import type { PageQuery, Tx } from "@erp4/platform";
import type { z } from "zod";
import type { ProductChangeRecord, ProductPlanImpact } from "../contract/schemas.ts";
import type { Decl } from "../domain/diff.ts";
import type { PlanEntry } from "../domain/plan.ts";

/** A registration row as G2 reads it. */
export interface RegistrationRow {
  readonly game_id: string;
  readonly product_id: string;
  /** The declaration in effect. */
  readonly declaration: Decl;
  readonly position: number;
  readonly registered_at: Date;
  readonly frozen: boolean;
  readonly renamed_from: string | null;
}

export type StoredEntry = PlanEntry & {
  readonly impact: z.output<typeof ProductPlanImpact> | null;
  /** The Job a confirmation started (set at admission, cleared with the entry). */
  readonly job_id: string | null;
};

export interface StoredPlan {
  readonly entries: readonly StoredEntry[];
  readonly code_digest: string;
  readonly computed_at: Date;
}

export type NewChange = Omit<z.output<typeof ProductChangeRecord>, "id" | "created_at"> & { readonly game_id: string };

export interface ProductRegistrations {
  /** Serialises syncs and confirmed applications of one game (api and apply) until the transaction ends. */
  lock(tx: Tx, gameId: string): Promise<void>;
  /** One game's rows, in position order. */
  listGame(tx: Tx, gameId: string): Promise<RegistrationRow[]>;
  insert(tx: Tx, rows: readonly Omit<RegistrationRow, "registered_at">[], now: Date): Promise<void>;
  update(
    tx: Tx,
    gameId: string,
    productId: string,
    patch: Partial<Pick<RegistrationRow, "declaration" | "position" | "frozen" | "renamed_from">>,
  ): Promise<void>;
  remove(tx: Tx, gameId: string, productId: string): Promise<void>;
  /** The row under a shared or exclusive lock (admission, import and placement share it; applying owns it); null: not registered. */
  lockRow(tx: Tx, gameId: string, productId: string, mode: "SHARE" | "UPDATE"): Promise<RegistrationRow | null>;
  readPlan(tx: Tx, gameId: string): Promise<StoredPlan | null>;
  writePlan(tx: Tx, gameId: string, plan: StoredPlan): Promise<void>;
  addChange(tx: Tx, change: NewChange, now: Date): Promise<void>;
  listChanges(
    tx: Tx,
    gameId: string,
    productId: string,
    query: PageQuery,
  ): Promise<{ items: z.output<typeof ProductChangeRecord>[]; total: number }>;
}

/** The Job types the engine runs (platform and game), known once the host froze them; throws before that. */
export interface JobCatalog {
  types(): readonly AnyJobType[];
}
