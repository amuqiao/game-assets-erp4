// Public contract of the games module (pure declarations): what the host and other modules may call.
import type { Page, PageQuery, Tx } from "@erp4/platform";
import type { AttributeConstraints, AttributeItemType, AttributeType, EnumValue } from "@erp4/sdk";
import type { z } from "zod";
import type {
  Decl,
  Product,
  ProductChangeRecord,
  ProductPlan,
  ProductPlanEntry,
  ProductPlanImpact,
} from "./schemas.ts";

/** Constraints as the stored JSON carries them (an absent bound may read as undefined). */
type StoredConstraints = { readonly [K in keyof AttributeConstraints]?: AttributeConstraints[K] | undefined };

export const GAMES_MODULE_ID = "games";

export {
  GAME_RETIRE_JOB_TYPE,
  GAME_UPGRADE_JOB_TYPE,
  GameRetirement,
  GameRetirementApplication,
  type GameRetirementView,
} from "./retirement.ts";

export {
  AppearanceColor,
  AppearanceIcon,
  AttributeDeclaration,
  AttributeItemType,
  AttributeSource,
  AttributeType,
  Product,
  ProductChangeRecord,
  ProductChangeRecordCategory,
  ProductPending,
  ProductPlan,
  ProductPlanChange,
  ProductPlanEntry,
  ProductPlanImpact,
  ProductPlanKind,
} from "./schemas.ts";

/** What one start-up sync changed, as `<game>/<product>` keys. */
export interface ProductSyncReport {
  /** Registered now (new products, and the frozen targets of renames). */
  readonly registered: readonly string[];
  /** Lossless differences taken into effect. */
  readonly adopted: readonly string[];
  /** Products with an entry in the plan, waiting for confirmation (frozen). */
  readonly pending: readonly string[];
}

/**
 * A registered product the code no longer declares (it waits for deletion or rename): the declaration in effect (the G2
 * representation), so items of it stay readable (titles, attribute types, source roles; ADR-0023 §4, ADR-0043 §4).
 */
export interface LeftProduct {
  readonly review_required?: boolean | undefined;
  readonly review_tags?: Readonly<Record<"approved" | "rejected", readonly string[]>> | undefined;
  readonly default_grades: readonly unknown[] | null;
  readonly id: string;
  readonly title_attribute: string;
  readonly attributes: readonly {
    readonly name: string;
    readonly type: AttributeType;
    readonly item_type: AttributeItemType | null;
    readonly constraints: StoredConstraints;
    readonly enum_values: readonly EnumValue[] | null;
    readonly required: boolean;
  }[];
  readonly media: { readonly content: readonly string[]; readonly report: readonly string[] | null };
  readonly sources: readonly {
    readonly role: string;
    readonly product_id: string;
    readonly required: boolean;
    readonly many: { readonly min: number; readonly max: number } | null;
    readonly required_on_restore: boolean;
  }[];
}

export type PlanEntryView = z.output<typeof ProductPlanEntry>;
export type ProductPlanView = z.output<typeof ProductPlan>;
export type ProductChangeRecordView = z.output<typeof ProductChangeRecord>;
export type ProductImpact = z.output<typeof ProductPlanImpact>;
/** The effective declaration of a registered product: the normalized declaration (ADR-0043 §1). */
export type EffectiveDeclaration = Decl;

export interface GamesService {
  /** api 启动：登记代码里的游戏（首次与最近见到的时间）；已登记而代码里不再声明的游戏处于待下线（ADR-0043 §8）。 */
  registerGames(tx: Tx): Promise<void>;
  /**
   * api 启动：每个游戏按声明顺序提交第一个未成功的数据升级（`games.upgrade` Job），规则见 ADR-0043 §8；返回提交了
   * 哪些（`<游戏>/<升级>`）。
   */
  submitUpgrades(tx: Tx): Promise<string[]>;
  /**
   * The start-up task of ADR-0043 (api only): registers new products, takes lossless differences into effect and writes
   * the change plan of every game, freezing the products it names. Runs in the caller's transaction; concurrent runs
   * of a game serialise.
   */
  syncProducts(tx: Tx): Promise<ProductSyncReport>;
  /** The worker's check (ADR-0043 §2): the games whose effective declarations differ from this process's code. */
  staleGames(tx: Tx): Promise<readonly string[]>;
  /** The game's registered products no longer declared in the code, with the declaration in effect. */
  leftProducts(tx: Tx, gameId: string): Promise<readonly LeftProduct[]>;
  /**
   * Admission, import, placement and storing take a shared lock on the products' registrations and refuse a frozen one
   * (422 `PRODUCT_FROZEN`, ADR-0043 §4). Locks in id order.
   */
  lockProducts(tx: Tx, gameId: string, productIds: readonly string[]): Promise<void>;
  /** A product the game declares in the code, as G2 publishes it (`pending: null`); undefined when not declared. */
  declaredProduct(gameId: string, productId: string): z.output<typeof Product> | undefined;

  /** The game's current plan. */
  readPlan(tx: Tx, gameId: string): Promise<ProductPlanView>;
  /** Recomputes the plan now (what the start-up does for one game), asking for `recheck` of these products. */
  recompute(tx: Tx, gameId: string, recheck?: readonly string[]): Promise<ProductPlanView>;
  /** Stores the counted impact on one entry. */
  setImpact(tx: Tx, gameId: string, productId: string, impact: ProductImpact): Promise<void>;
  /** Records the Job a confirmation started on its entry. PRODUCT_NOT_PENDING when the product has none. */
  markApplying(tx: Tx, gameId: string, productId: string, jobId: string): Promise<void>;
  /** The registered product's row under an exclusive lock (applying owns it); null: not registered. */
  lockForApply(
    tx: Tx,
    gameId: string,
    productId: string,
  ): Promise<{ effective: EffectiveDeclaration; frozen: boolean } | null>;
  /**
   * Finishes a confirmed entry in the applying transaction: the code's declaration becomes the effective one (a deleted
   * product's row goes, a renamed one's old row goes), the entry leaves the plan, the product thaws, one change record
   * is written and audited.
   */
  completeEntry(
    tx: Tx,
    gameId: string,
    entry: PlanEntryView,
    outcome: { readonly items_affected: number; readonly items_trashed: number },
  ): Promise<void>;
  listChanges(tx: Tx, gameId: string, productId: string, query: PageQuery): Promise<Page<ProductChangeRecordView>>;
}
