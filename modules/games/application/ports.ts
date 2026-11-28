// Ports of the games module: the registration repository and the Job type catalog the engine was built with.
import type { AnyJobType } from "@erp4/jobs";
import type { Tx } from "@erp4/platform";
import type { DeclaredProduct, Registration } from "../domain/sync-plan.ts";
import type { ProductView } from "./projection.ts";

/** A registration row as G2 reads it. */
export interface RegistrationRow {
  readonly game_id: string;
  readonly product_id: string;
  readonly declaration: Omit<ProductView, "deactivated_at">;
  readonly position: number;
  readonly registered_at: Date;
  readonly deactivated_at: Date | null;
}

export interface ProductRegistrations {
  /** Serialises concurrent syncs (api and worker start together) until the transaction ends. */
  lock(tx: Tx): Promise<void>;
  listAll(tx: Tx): Promise<Registration[]>;
  /** One game's rows, in position order. */
  listGame(tx: Tx, gameId: string): Promise<RegistrationRow[]>;
  insert(tx: Tx, products: readonly DeclaredProduct<Omit<ProductView, "deactivated_at">>[], now: Date): Promise<void>;
  refresh(tx: Tx, products: readonly DeclaredProduct<Omit<ProductView, "deactivated_at">>[]): Promise<void>;
  deactivate(tx: Tx, keys: readonly { game_id: string; product_id: string }[], now: Date): Promise<void>;
}

/** The Job types the engine runs (platform and game), known once the host froze them; throws before that. */
export interface JobCatalog {
  types(): readonly AnyJobType[];
}
