// Reading and editing grade ladders (L1–L5; ADR-0023 §4 「运行时编辑」, M5 2C). Saving and going back to the code default
// lock the ladder row FOR UPDATE (the platform lock order: ladder row → items), check `If-Match`, check the GRADE_*
// rules, write the snapshot and the tombstones and regrade every item of the product (deleted ones too) in one
// statement, all in the caller's transaction; the preview runs the same checks and the same compiler without writing or
// locking. The ETag covers the revision, the rules in effect and the code default's digest, so a changed code default
// makes old tags stale.
import { type ActionState, AppError, checkIfMatch, etagOf, type ObjectRef, type Page, type Tx } from "@erp4/platform";
import type { GameDeclaration } from "@erp4/sdk";
import type { Condition, FrozenGrade, ItemSummary } from "../contract/index.ts";
import type { ResolvedGrade } from "../domain/conditions.ts";
import { digestOf } from "../domain/digest.ts";
import { buriedBy, checkLadder, missingCurveGrades, tallyPreview } from "../domain/ladders.ts";
import type { Catalog, ProductSpec } from "../domain/products.ts";
import type { ItemsDeps } from "./deps.ts";
import { codeLadder, frozenGrades, gradingOf } from "./ladders.ts";
import type { CodeLadder, LadderRow } from "./ports.ts";
import { isItemId, issuesError } from "./problems.ts";
import { summariesOf } from "./views.ts";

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

/** The product a ladder belongs to: its spec (declared or deactivated) and what the code asks for (null once gone). */
interface LadderProduct {
  readonly game: GameDeclaration;
  readonly catalog: Catalog;
  readonly product: ProductSpec;
  readonly code: CodeLadder | null;
}

function codeOf(game: GameDeclaration, productId: string): CodeLadder | null {
  const declared = game.products.find((p) => p.id === productId);
  return declared === undefined ? null : codeLadder(game.id, declared);
}

async function ladderProduct(tx: Tx, deps: ItemsDeps, gameId: string, productId: string): Promise<LadderProduct> {
  const game = deps.catalogs.game(gameId);
  const catalog = await deps.catalogs.load(tx, gameId);
  const product = catalog.product(productId);
  if (product === undefined) throw new AppError("NOT_FOUND", { detail: `产品 ${productId}` });
  return { game, catalog, product, code: codeOf(game, productId) };
}

const missingRow = (gameId: string, productId: string) =>
  new Error(`No grade ladder row for ${gameId}/${productId}: the start-up sync did not run`);

const etagOfRow = (row: LadderRow) => etagOf(row.revision, row.digest, row.code_digest);

function refused(deps: ItemsDeps, code: string): ActionState {
  const definition = deps.errors.get(code);
  if (definition === undefined) throw new Error(`Action reason ${code} is not a registered error code`);
  return { allowed: false, reason_code: code, reason: definition.title };
}

const gradeViews = (grades: readonly FrozenGrade[]): GradeView[] =>
  grades.map((g) => ({ id: g.id, title: g.title, groups: g.groups.map((group) => [...group] as Condition[]) }));

/** The representation; `actions` judge as the writes do (deactivated product, nothing to reset). */
function viewOf(deps: ItemsDeps, at: LadderProduct, row: LadderRow, tombstones: readonly string[]): LadderView {
  const reset = !at.product.grading
    ? refused(deps, "GRADE_NOT_ENABLED")
    : row.source !== "RUNTIME"
      ? refused(deps, "GRADE_LADDER_NOT_OVERRIDDEN")
      : at.code === null
        ? refused(deps, "PRODUCT_FROZEN")
        : { allowed: true };
  return {
    product_id: row.product_id,
    source: row.source,
    revision: row.revision,
    grades: gradeViews(row.grades),
    code_default: at.code === null || at.code.source === "NONE" ? null : gradeViews(at.code.grades),
    tombstones: [...tombstones],
    updated_at: row.updated_at?.toISOString() ?? null,
    actions: {
      save: !at.product.active
        ? refused(deps, "PRODUCT_FROZEN")
        : !at.product.grading
          ? refused(deps, "GRADE_NOT_ENABLED")
          : { allowed: true },
      reset,
    },
  };
}

async function tombstonesOf(tx: Tx, deps: ItemsDeps, gameId: string, productId: string): Promise<readonly string[]> {
  return (await deps.ladders.tombstones(tx, gameId, [productId])).get(productId) ?? [];
}

/** The grade ids the curves of the game's allocators and exporters name for the product (ADR-0023 §4). */
function curveGrades(game: GameDeclaration, productId: string): string[] {
  const curves = [...(game.allocators ?? []), ...(game.exporters ?? [])].flatMap((d) => d.curves ?? []);
  return curves
    .filter((curve) => curve.product === productId)
    .flatMap((curve) => [...curve.initial, ...curve.cycle])
    .flatMap((row) => ("grade" in row.match ? [row.match.grade] : []));
}

/**
 * The checks of a ladder to save or try (L3, L5): an active product, then the domain checks (limits, reserved ids,
 * shape and conditions, tombstones — the code default's ids may always come back), then the grades curves name.
 */
function judgeLadder(
  at: LadderProduct,
  grades: readonly GradeView[],
  tombstones: readonly string[],
): readonly ResolvedGrade[] {
  if (!at.product.active) throw new AppError("PRODUCT_FROZEN", { detail: at.product.id });
  if (!at.product.grading) throw new AppError("GRADE_NOT_ENABLED", { detail: at.product.id });
  const codeIds = new Set(at.code?.grades.map((g) => g.id) ?? []);
  const check = checkLadder(at.catalog, at.product, grades, new Set(tombstones.filter((id) => !codeIds.has(id))));
  if (!check.ok) throw issuesError(check.problem.code, check.problem.issues);
  const missing = missingCurveGrades(grades, curveGrades(at.game, at.product.id));
  if (missing.length > 0)
    throw new AppError("GRADE_REFERENCED_BY_CURVE", {
      detail: `分配算子或导出器的曲线引用了档位 ${missing.join("、")}，阶梯里必须保留`,
      errors: [{ pointer: "/grades", code: "REQUIRED", message: `缺少曲线引用的档位：${missing.join("、")}` }],
    });
  return check.resolved;
}

const ladderRef = (at: LadderProduct, productId: string): ObjectRef => {
  const declared = at.game.products.find((p) => p.id === productId);
  return { kind: "GRADE_LADDER", id: productId, name: declared?.title ?? productId };
};

const auditSnapshot = (row: LadderRow, tombstones: readonly string[]) => ({
  source: row.source,
  grades: row.grades,
  tombstones: [...tombstones],
});

/**
 * The write both L3 and L4 end with, after the row is locked and checked: the new rules, the grade ids they remove for
 * good as tombstones, every item regraded (deleted ones too), the audit record.
 */
async function writeLadder(
  tx: Tx,
  deps: ItemsDeps,
  at: LadderProduct,
  locked: { readonly row: LadderRow; readonly tombstones: readonly string[] },
  next: { readonly source: LadderRow["source"]; readonly grades: readonly FrozenGrade[]; readonly digest: string },
  grading: readonly ResolvedGrade[],
  action: "GRADE_LADDER_SAVE" | "GRADE_LADDER_RESET",
): Promise<LadderHead> {
  const { row } = locked;
  const buried = buriedBy(
    row.grades.map((g) => g.id),
    next.grades.map((g) => g.id),
    at.code?.grades.map((g) => g.id) ?? [],
  );
  const written = await deps.ladders.write(tx, { game_id: row.game_id, product_id: row.product_id, ...next });
  await deps.ladders.bury(tx, row.game_id, row.product_id, buried);
  await deps.items.regradeProduct(tx, row.game_id, row.product_id, grading);
  const tombstones = [...new Set([...locked.tombstones, ...buried])].sort();
  await deps.audit.record(tx, {
    object: ladderRef(at, row.product_id),
    action,
    before: auditSnapshot(row, locked.tombstones),
    after: auditSnapshot(written, tombstones),
  });
  return { view: viewOf(deps, at, written, tombstones), etag: etagOfRow(written) };
}

/** L2: the row's rules with the code default, tombstones and `actions`. */
export async function getLadder(tx: Tx, deps: ItemsDeps, gameId: string, productId: string): Promise<LadderHead> {
  const at = await ladderProduct(tx, deps, gameId, productId);
  const row = await deps.ladders.read(tx, gameId, productId);
  if (row === undefined) throw missingRow(gameId, productId);
  return { view: viewOf(deps, at, row, await tombstonesOf(tx, deps, gameId, productId)), etag: etagOfRow(row) };
}

/** L1: the game's ladders by product id. */
export async function listLadders(
  tx: Tx,
  deps: ItemsDeps,
  gameId: string,
  query: LadderListQuery,
): Promise<Page<LadderView>> {
  const game = deps.catalogs.game(gameId);
  const catalog = await deps.catalogs.load(tx, gameId);
  const { rows, total } = await deps.ladders.list(tx, {
    game_id: gameId,
    ...(query.product_id === undefined ? {} : { product_ids: query.product_id }),
    ...(query.source === undefined ? {} : { sources: query.source }),
    offset: (query.page - 1) * query.page_size,
    limit: query.page_size,
  });
  const tombstones = await deps.ladders.tombstones(
    tx,
    gameId,
    rows.map((r) => r.product_id),
  );
  const items = rows.map((row) => {
    const product = catalog.product(row.product_id);
    if (product === undefined) throw new Error(`Ladder row of unknown product ${gameId}/${row.product_id}`);
    const at = { game, catalog, product, code: codeOf(game, row.product_id) };
    return viewOf(deps, at, row, tombstones.get(row.product_id) ?? []);
  });
  return { items, total, page: query.page, page_size: query.page_size };
}

/** L3: replaces the rules in effect with a runtime ladder. */
export async function saveLadder(
  tx: Tx,
  deps: ItemsDeps,
  gameId: string,
  productId: string,
  input: { readonly ifMatch: string | undefined; readonly grades: readonly GradeView[] },
): Promise<LadderHead> {
  const at = await ladderProduct(tx, deps, gameId, productId);
  const row = await deps.ladders.lockUpdate(tx, gameId, productId);
  if (row === undefined) throw missingRow(gameId, productId);
  checkIfMatch(input.ifMatch, etagOfRow(row));
  const tombstones = await tombstonesOf(tx, deps, gameId, productId);
  const grading = judgeLadder(at, input.grades, tombstones);
  const grades = frozenGrades(input.grades);
  return writeLadder(
    tx,
    deps,
    at,
    { row, tombstones },
    { source: "RUNTIME", grades, digest: digestOf({ source: "RUNTIME", grades }) },
    grading,
    "GRADE_LADDER_SAVE",
  );
}

/** L4: back to the code default (or to no rules when the code declares none). */
export async function resetLadder(
  tx: Tx,
  deps: ItemsDeps,
  gameId: string,
  productId: string,
  ifMatch: string | undefined,
): Promise<LadderHead> {
  const at = await ladderProduct(tx, deps, gameId, productId);
  const row = await deps.ladders.lockUpdate(tx, gameId, productId);
  if (row === undefined) throw missingRow(gameId, productId);
  checkIfMatch(ifMatch, etagOfRow(row));
  if (!at.product.grading) throw new AppError("GRADE_NOT_ENABLED", { detail: productId });
  if (row.source !== "RUNTIME") throw new AppError("GRADE_LADDER_NOT_OVERRIDDEN", { detail: productId });
  // A product that left the code has no default to go back to.
  if (at.code === null) throw new AppError("PRODUCT_FROZEN", { detail: productId });
  const tombstones = await tombstonesOf(tx, deps, gameId, productId);
  return writeLadder(
    tx,
    deps,
    at,
    { row, tombstones },
    { source: at.code.source, grades: at.code.grades, digest: at.code.digest },
    gradingOf(at.catalog, at.product, { ...at.code, invalid: false }),
    "GRADE_LADDER_RESET",
  );
}

/** L5: what saving `grades` would do to the live items — counts per grade before and after, and changed samples. */
export async function previewLadder(
  tx: Tx,
  deps: ItemsDeps,
  gameId: string,
  productId: string,
  request: LadderPreviewRequest,
): Promise<LadderPreview> {
  const at = await ladderProduct(tx, deps, gameId, productId);
  const row = await deps.ladders.read(tx, gameId, productId);
  if (row === undefined) throw missingRow(gameId, productId);
  const grading = judgeLadder(at, request.grades, await tombstonesOf(tx, deps, gameId, productId));
  const { pairs, samples } = await deps.ladders.preview(tx, gameId, productId, grading, request.sample_limit);
  const tally = tallyPreview(
    pairs,
    row.grades.map((g) => g.id),
    request.grades.map((g) => g.id),
  );
  const summaries = await summariesOf(
    tx,
    deps.items,
    at.catalog,
    samples.map((s) => s.id),
    isItemId,
  );
  return {
    ...tally,
    changed_samples: samples.map((sample, index) => ({
      item: summaries[index] as ItemSummary,
      before: sample.before,
      after: sample.after,
    })),
  };
}
