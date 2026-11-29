// What the production use cases need: the items service (through its contract), transactions and the frozen registry.
import type { ItemsService } from "@erp4/mod-items";
import type { Database, FrozenRegistry } from "@erp4/platform";

export type ItemsPort = Pick<
  ItemsService,
  "createItems" | "registerBlob" | "putBlob" | "lockAlive" | "facts" | "readBlob" | "gradeLadderSnapshot" | "matchGrade"
>;

export interface ProductionDeps {
  readonly items: ItemsPort;
  readonly database: Pick<Database, "transaction">;
  readonly registry: FrozenRegistry;
}

/** The basis key of the frozen ladder of the target grade's product (ADR-0023, ADR-0025 §1). */
export const GRADE_LADDER = "grade_ladder";
/** The basis key of a batch's frozen plan: each entry's parsed parameters (ADR-0015 §7). */
export const BATCH_PLAN = "batch_plan";
