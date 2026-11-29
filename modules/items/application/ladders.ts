// Grade ladder rows (ADR-0023 §4): every declared product has one, holding the rules in effect and their digest. At
// start-up both processes insert missing rows; only the api process regrades: lock the row FOR UPDATE, compare the
// code default's digest, and only when it differs write the new snapshot and regrade all the product's items (deleted
// ones too) in one statement. Rows are visited in (game, product) order so concurrent starts never dead-lock.
import { AppError, type FrozenRegistry, type Tx } from "@erp4/platform";
import type { GradeDeclaration, ProductDeclaration } from "@erp4/sdk";
import type {
  FrozenGrade,
  GradeLadderSnapshot,
  GradeMatch,
  LadderSyncReport,
  MatchGradeInput,
} from "../contract/index.ts";
import { resolveGrades } from "../domain/conditions.ts";
import { digestOf } from "../domain/digest.ts";
import type { Catalogs } from "./catalog.ts";
import type { ItemStore, LadderRow, LadderStore } from "./ports.ts";

export interface LadderDeps {
  readonly registry: FrozenRegistry;
  readonly catalogs: Catalogs;
  readonly items: ItemStore;
  readonly ladders: LadderStore;
}

/** Plain data copy of a declaration (no readonly proxies or extra keys), as stored and frozen. */
function frozenGrades(grades: readonly GradeDeclaration[]): FrozenGrade[] {
  return grades.map((g) => ({
    id: g.id,
    title: g.title,
    groups: g.groups.map((group) => group.map((c) => ({ ...c }) as FrozenGrade["groups"][number][number])),
  }));
}

/** The row the code asks for: the default ladder (`CODE`) or none (`NONE`), with its digest. */
export function codeLadder(gameId: string, product: ProductDeclaration): Omit<LadderRow, "revision"> {
  const source = product.default_grades === undefined ? "NONE" : "CODE";
  const grades = frozenGrades(product.default_grades ?? []);
  return { game_id: gameId, product_id: product.id, source, grades, digest: digestOf({ source, grades }) };
}

const key = (gameId: string, productId: string) => `${gameId}/${productId}`;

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
      if (row.digest === code.digest) continue;
      await deps.ladders.rewrite(tx, code);
      const catalog = await deps.catalogs.load(tx, code.game_id);
      const product = catalog.product(code.product_id);
      if (product === undefined)
        throw new Error(`Declared product ${key(code.game_id, code.product_id)} is not in the catalog`);
      const items = await deps.items.regradeProduct(
        tx,
        code.game_id,
        code.product_id,
        resolveGrades(catalog, product, code.grades),
      );
      regraded.push({ product: key(code.game_id, code.product_id), items });
    }
  }
  return { created: created.map((r) => key(r.game_id, r.product_id)), regraded };
}

/** The rules in effect now (no lock), to freeze into a Job's basis. */
export async function gradeLadderSnapshot(
  tx: Tx,
  deps: Pick<LadderDeps, "ladders">,
  gameId: string,
  productId: string,
): Promise<GradeLadderSnapshot> {
  const row = await deps.ladders.read(tx, gameId, productId);
  if (row === undefined) throw new AppError("PRODUCT_NOT_FOUND", { detail: `${gameId}/${productId}` });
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
