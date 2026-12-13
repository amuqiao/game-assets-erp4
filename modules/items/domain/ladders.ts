// Runtime grade ladders (ADR-0023 §4 「运行时编辑」): the checks a saved or tried ladder must pass, the ladder that puts
// every item in PENDING, and the before / after tally of a preview. The same rules as the assembly check of
// `default_grades` (apps/server/host/assembly/validate-products.ts): grade ids of 1–32 letters, digits, `_` or `-`, not
// reserved, unique; a title; at least one group; at most 50 grades, 8 groups a grade, 20 conditions a group and 2000
// values in all (EQ / CONTAINS 1, IN / NOT_IN their length, RANGE / LENGTH 2, EXISTS 0).
import { type Condition, type GradeRules, type ResolvedGrade, resolveConditions } from "./conditions.ts";
import { type Issue, issue } from "./issues.ts";
import type { Catalog, ProductSpec } from "./products.ts";

export const UNGRADED = "UNGRADED";
export const PENDING = "PENDING";
export const RESERVED_GRADE_IDS: readonly string[] = [UNGRADED, PENDING];
export const LADDER_LIMITS = { grades: 50, groups: 8, conditions: 20, values: 2000 } as const;
const GRADE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;

/**
 * The ladder of a runtime ladder the code no longer fits: one grade, PENDING, whose only group has no condition, so
 * the grading compiler puts every item there (an empty AND holds).
 */
export const PENDING_LADDER: readonly ResolvedGrade[] = [{ id: PENDING, groups: [[]] }];

export interface LadderGrade extends GradeRules {
  readonly title: string;
}

/** How many values a condition holds toward the 2000 limit. */
export function valuesOf(condition: Condition): number {
  switch (condition.op) {
    case "EXISTS":
      return 0;
    case "EQ":
      return Array.isArray(condition.value) ? Math.max(1, condition.value.length) : 1;
    case "CONTAINS":
      return 1;
    case "IN":
    case "NOT_IN":
      return condition.value.length;
    case "RANGE":
    case "LENGTH":
      return 2;
  }
}

/** The failed check, with field issues relative to the request body (`grades/2/groups/0/1/attribute`). */
export type LadderProblem = {
  readonly code: "GRADE_LIMIT_EXCEEDED" | "GRADE_ID_RESERVED" | "GRADE_LADDER_INVALID" | "GRADE_ID_TOMBSTONED";
  readonly issues: readonly Issue[];
};

export type LadderCheck =
  | { readonly ok: true; readonly resolved: readonly ResolvedGrade[] }
  | { readonly ok: false; readonly problem: LadderProblem };

const failed = (code: LadderProblem["code"], issues: readonly Issue[]): LadderCheck => ({
  ok: false,
  problem: { code, issues },
});

/** The limits: one problem listing every limit the ladder breaks. */
function limitIssues(grades: readonly LadderGrade[]): Issue[] {
  const issues: Issue[] = [];
  if (grades.length > LADDER_LIMITS.grades)
    issues.push(issue(["grades"], "TOO_LONG", `最多 ${LADDER_LIMITS.grades} 档，现有 ${grades.length} 档`));
  let values = 0;
  grades.forEach((grade, g) => {
    if (grade.groups.length > LADDER_LIMITS.groups)
      issues.push(issue(["grades", g, "groups"], "TOO_LONG", `每档最多 ${LADDER_LIMITS.groups} 组`));
    grade.groups.forEach((group, k) => {
      if (group.length > LADDER_LIMITS.conditions)
        issues.push(issue(["grades", g, "groups", k], "TOO_LONG", `每组最多 ${LADDER_LIMITS.conditions} 条`));
      for (const condition of group) values += valuesOf(condition);
    });
  });
  if (values > LADDER_LIMITS.values)
    issues.push(issue(["grades"], "TOO_LONG", `合计最多 ${LADDER_LIMITS.values} 个值，现有 ${values} 个`));
  return issues;
}

/** Ids, titles and groups, then every condition against the product's declarations. */
function shapeIssues(catalog: Catalog, product: ProductSpec, grades: readonly LadderGrade[]): Issue[] {
  const issues: Issue[] = [];
  const seen = new Set<string>();
  grades.forEach((grade, g) => {
    if (!GRADE_ID.test(grade.id))
      issues.push(
        issue(["grades", g, "id"], "NOT_ALLOWED", "档位 id 须为 1–32 个字母、数字、_ 或 -，以字母或数字开头"),
      );
    else if (seen.has(grade.id)) issues.push(issue(["grades", g, "id"], "DUPLICATE", `档位 id「${grade.id}」重复`));
    seen.add(grade.id);
    if (grade.title.trim() === "") issues.push(issue(["grades", g, "title"], "REQUIRED", "档位需要名称"));
    if (grade.groups.length === 0) issues.push(issue(["grades", g, "groups"], "REQUIRED", "至少一组条件"));
    grade.groups.forEach((group, k) => {
      const check = resolveConditions(catalog, product, group);
      if (!check.ok) issues.push(...check.issues.map((i) => ({ ...i, path: ["grades", g, "groups", k, ...i.path] })));
    });
  });
  return issues;
}

/**
 * Checks a ladder to save or try, in this order (each a problem of its own): limits, reserved ids, shape and
 * conditions, tombstoned ids (`tombstones` already leaves out the code default's ids, which may always come back).
 */
export function checkLadder(
  catalog: Catalog,
  product: ProductSpec,
  grades: readonly LadderGrade[],
  tombstones: ReadonlySet<string>,
): LadderCheck {
  const limits = limitIssues(grades);
  if (limits.length > 0) return failed("GRADE_LIMIT_EXCEEDED", limits);
  const reserved = grades.flatMap((grade, g) =>
    RESERVED_GRADE_IDS.includes(grade.id)
      ? [issue(["grades", g, "id"], "NOT_ALLOWED", `「${grade.id}」是平台保留值，不能用作档位 id`)]
      : [],
  );
  if (reserved.length > 0) return failed("GRADE_ID_RESERVED", reserved);
  const shape = shapeIssues(catalog, product, grades);
  if (shape.length > 0) return failed("GRADE_LADDER_INVALID", shape);
  const buried = grades.flatMap((grade, g) =>
    tombstones.has(grade.id)
      ? [issue(["grades", g, "id"], "NOT_ALLOWED", `档位 id「${grade.id}」删除过，不能复用`)]
      : [],
  );
  if (buried.length > 0) return failed("GRADE_ID_TOMBSTONED", buried);
  const resolved = resolveFitting(catalog, product, grades);
  if (resolved === null) throw new Error("A ladder whose conditions all checked did not resolve");
  return { ok: true, resolved };
}

/** The grade ids curves name (ADR-0023 §4) that the ladder lacks, in the order given. */
export function missingCurveGrades(grades: readonly GradeRules[], referenced: readonly string[]): string[] {
  const present = new Set(grades.map((g) => g.id));
  return [...new Set(referenced)].filter((id) => !present.has(id));
}

/** Grade ids a write removes for good: in the old rules, in neither the new ones nor the code default. */
export function buriedBy(
  before: readonly string[],
  after: readonly string[],
  codeDefault: readonly string[],
): string[] {
  const kept = new Set([...after, ...codeDefault]);
  return [...new Set(before)].filter((id) => !kept.has(id)).sort();
}

/** The resolved ladder when every condition still fits the declarations, else null (a stale runtime ladder). */
export function resolveFitting(
  catalog: Catalog,
  product: ProductSpec,
  grades: readonly GradeRules[],
): ResolvedGrade[] | null {
  const resolved: ResolvedGrade[] = [];
  for (const grade of grades) {
    const groups = [];
    for (const group of grade.groups) {
      const check = resolveConditions(catalog, product, group);
      if (!check.ok) return null;
      groups.push(check.resolved);
    }
    resolved.push({ id: grade.id, groups });
  }
  return resolved;
}

/** Why a stored runtime ladder no longer fits, one line per broken condition (empty when it fits). */
export function staleReasons(catalog: Catalog, product: ProductSpec, grades: readonly GradeRules[]): string[] {
  return grades.flatMap((grade) =>
    grade.groups.flatMap((group, k) => {
      const check = resolveConditions(catalog, product, group);
      return check.ok
        ? []
        : check.issues.map((i) => `档位 ${grade.id} 第 ${k + 1} 组第 ${Number(i.path[0]) + 1} 条：${i.message}`);
    }),
  );
}

export interface BeforeAfterCount {
  readonly before_count: number;
  readonly after_count: number;
}

export interface PreviewTally {
  readonly grades: (BeforeAfterCount & { readonly id: string })[];
  readonly ungraded: BeforeAfterCount;
}

/**
 * Per grade counts from the `(before, after)` pairs of one aggregate: the tried ladder's grades in order, then the
 * grades only the rules in effect had, then any other grade items held before (PENDING while waiting); UNGRADED apart.
 */
export function tallyPreview(
  pairs: readonly { readonly before: string; readonly after: string; readonly count: number }[],
  current: readonly string[],
  tried: readonly string[],
): PreviewTally {
  const before = new Map<string, number>();
  const after = new Map<string, number>();
  for (const pair of pairs) {
    before.set(pair.before, (before.get(pair.before) ?? 0) + pair.count);
    after.set(pair.after, (after.get(pair.after) ?? 0) + pair.count);
  }
  const ids = [...tried, ...current.filter((id) => !tried.includes(id))];
  ids.push(...[...before.keys()].filter((id) => id !== UNGRADED && !ids.includes(id)).sort());
  const countOf = (id: string) => ({ before_count: before.get(id) ?? 0, after_count: after.get(id) ?? 0 });
  return { grades: ids.map((id) => ({ id, ...countOf(id) })), ungraded: countOf(UNGRADED) };
}
