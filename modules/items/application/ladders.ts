// Grade ladder rows (ADR-0023 §4): every declared product has one, holding the rules in effect and their digest. At
// start-up both processes insert missing rows; only the api process regrades: lock the row FOR UPDATE and compare the
// code default's digest with the row's `code_digest`. Under the code's rules (CODE / NONE) a change writes the new
// snapshot and regrades all the product's items (deleted ones too) in one statement. Under a runtime ladder the rules
// stay; the row takes the new code digest, and when the runtime rules stop (or start again) to fit the declarations
// the row is marked invalid (or valid) and every item regraded — PENDING while invalid (GRADE_LADDER_INVALID). Rows are
// visited in (game, product) order so concurrent starts never dead-lock.
import { AppError, type FrozenRegistry, type Tx } from "@erp4/platform";
import { hasProductGrades, type ProductDeclaration } from "@erp4/sdk";
import type {
  FrozenGrade,
  GradeLadderSnapshot,
  GradeMatch,
  LadderSyncReport,
  MatchGradeInput,
} from "../contract/index.ts";
import { type GradeRules, type ResolvedGrade, resolveGrades } from "../domain/conditions.ts";
import { digestOf } from "../domain/digest.ts";
import { PENDING_LADDER, resolveFitting } from "../domain/ladders.ts";
import type { Catalog, ProductSpec } from "../domain/products.ts";
import type { Catalogs } from "./catalog.ts";
import type { CodeLadder, ItemStore, LadderRow, LadderStore } from "./ports.ts";

export interface LadderDeps {
  readonly registry: FrozenRegistry;
  readonly catalogs: Catalogs;
  readonly items: ItemStore;
  readonly ladders: LadderStore;
}

/** Plain data copy of a declaration or a request (no readonly proxies or extra keys), as stored and frozen. */
export function frozenGrades(
  grades: readonly { readonly id: string; readonly title: string; readonly groups: readonly (readonly object[])[] }[],
): FrozenGrade[] {
  return grades.map((g) => ({
    id: g.id,
    title: g.title,
    groups: g.groups.map((group) => group.map((c) => ({ ...c }) as FrozenGrade["groups"][number][number])),
  }));
}

/** The row the code asks for: the default ladder (`CODE`) or none (`NONE`), with its digest. */
export function codeLadder(gameId: string, product: ProductDeclaration): CodeLadder {
  const source = hasProductGrades(product) ? "CODE" : "NONE";
  const grades = frozenGrades(product.default_grades ?? []);
  return { game_id: gameId, product_id: product.id, source, grades, digest: digestOf({ source, grades }) };
}

const key = (gameId: string, productId: string) => `${gameId}/${productId}`;

/**
 * How the row's rules grade items now: the code's rules resolved (a mismatch is a configuration error and throws), a
 * runtime ladder resolved when it still fits, else (marked invalid, or not yet marked by the api start) PENDING.
 */
export function gradingOf(
  catalog: Catalog,
  product: ProductSpec,
  row: { readonly source: LadderRow["source"]; readonly invalid: boolean; readonly grades: readonly GradeRules[] },
): readonly ResolvedGrade[] {
  if (!product.grading) return [];
  if (row.source !== "RUNTIME") return resolveGrades(catalog, product, row.grades);
  if (row.invalid) return PENDING_LADDER;
  return resolveFitting(catalog, product, row.grades) ?? PENDING_LADDER;
}

export async function syncGradeLadders(
  tx: Tx,
  deps: LadderDeps,
  options: { readonly regrade: boolean },
): Promise<LadderSyncReport> {
  const wanted = deps.registry.games
    .flatMap((game) => game.products.map((product) => codeLadder(game.id, product)))
    .sort((a, b) => (key(a.game_id, a.product_id) < key(b.game_id, b.product_id) ? -1 : 1));
  const created = await deps.ladders.insertMissing(tx, wanted);
  const regraded: { product: string; items: number }[] = [];
  if (options.regrade) {
    for (const code of wanted) {
      const row = await deps.ladders.lockUpdate(tx, code.game_id, code.product_id);
      if (row === undefined) throw new Error(`Ladder row ${key(code.game_id, code.product_id)} vanished after insert`);
      const catalog = await deps.catalogs.load(tx, code.game_id);
      const product = catalog.product(code.product_id);
      if (product === undefined)
        throw new Error(`Declared product ${key(code.game_id, code.product_id)} is not in the catalog`);
      let grading: readonly ResolvedGrade[];
      if (code.source === "NONE") {
        if (row.source === "NONE" && row.code_digest === code.digest && row.digest === code.digest) continue;
        await deps.ladders.rewrite(tx, code);
        grading = [];
      } else if (row.source === "RUNTIME") {
        const fitting = resolveFitting(catalog, product, row.grades);
        const invalid = fitting === null;
        if (row.code_digest === code.digest && row.invalid === invalid) continue;
        await deps.ladders.syncRuntime(tx, code.game_id, code.product_id, { code_digest: code.digest, invalid });
        // The rules in effect did not change: items are regraded only when the ladder stops or starts to fit.
        if (row.invalid === invalid) continue;
        grading = fitting ?? PENDING_LADDER;
      } else {
        if (row.code_digest === code.digest && row.digest === code.digest) continue;
        await deps.ladders.rewrite(tx, code);
        grading = resolveGrades(catalog, product, code.grades);
      }
      const items = await deps.items.regradeProduct(tx, code.game_id, code.product_id, grading);
      regraded.push({ product: key(code.game_id, code.product_id), items });
    }
  }
  return { created: created.map((r) => key(r.game_id, r.product_id)), regraded };
}

/**
 * The rules in effect now (no lock), to freeze into a Job's basis; a runtime ladder the code no longer fits leaves
 * nothing to judge a target grade with (409 GRADE_LADDER_PENDING).
 */
export async function gradeLadderSnapshot(
  tx: Tx,
  deps: Pick<LadderDeps, "ladders" | "catalogs">,
  gameId: string,
  productId: string,
): Promise<GradeLadderSnapshot> {
  const row = await deps.ladders.read(tx, gameId, productId);
  if (row === undefined) throw new AppError("PRODUCT_NOT_FOUND", { detail: `${gameId}/${productId}` });
  const currentCatalog = await deps.catalogs.load(tx, gameId);
  const currentProduct = currentCatalog.product(productId);
  if (currentProduct === undefined) throw new AppError("PRODUCT_NOT_FOUND", { detail: `${gameId}/${productId}` });
  if (!currentProduct.grading) throw new AppError("GRADE_NOT_ENABLED", { detail: productId });
  if (row.source === "RUNTIME") {
    const catalog = await deps.catalogs.load(tx, gameId);
    const product = catalog.product(productId);
    if (product === undefined) throw new AppError("PRODUCT_NOT_FOUND", { detail: `${gameId}/${productId}` });
    if (gradingOf(catalog, product, row) === PENDING_LADDER)
      throw new AppError("GRADE_LADDER_PENDING", { detail: `${gameId}/${productId}` });
  }
  return { game_id: gameId, product_id: productId, digest: row.digest, grades: row.grades };
}

/** `matched` under a frozen snapshot: the grading compiler, selected rather than stored. */
export async function matchGrade(
  tx: Tx,
  deps: Pick<LadderDeps, "catalogs" | "items">,
  input: MatchGradeInput,
): Promise<GradeMatch[]> {
  const { snapshot } = input;
  if (input.item_ids.length === 0) return [];
  const catalog = await deps.catalogs.load(tx, snapshot.game_id);
  const product = catalog.product(snapshot.product_id);
  if (product === undefined) throw new AppError("PRODUCT_NOT_FOUND", { detail: snapshot.product_id });
  const grades = resolveGrades(catalog, product, snapshot.grades);
  const records = await deps.items.records(tx, snapshot.game_id, input.item_ids);
  const foreign = records.filter((r) => r.product_id !== snapshot.product_id).map((r) => r.id);
  if (foreign.length > 0 || records.length !== new Set(input.item_ids).size)
    throw new Error(`matchGrade got items that are not ${snapshot.product_id} items of ${snapshot.game_id}`);
  const matched = await deps.items.match(tx, snapshot.game_id, input.item_ids, grades, input.target_grade);
  return input.item_ids.map((id) => {
    const value = matched.get(id);
    if (value === undefined) throw new Error(`Item ${id} was not judged`);
    return { item_id: id, matched: value };
  });
}
