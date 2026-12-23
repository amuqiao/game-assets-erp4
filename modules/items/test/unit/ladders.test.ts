// Runtime grade ladder rules (ADR-0023 §4 「运行时编辑」) on in-memory stores: the checks and their order (limits,
// reserved ids, shape and conditions with pointers, tombstones, curves), tombstones the code default's ids never enter,
// If-Match, deactivated products, going back to the default, the preview tally and how a stale runtime ladder grades.
import {
  AppError,
  type AuditEntry,
  createErrorRegistry,
  etagOf,
  type FrozenRegistry,
  PLATFORM_ERRORS,
  type Tx,
} from "@erp4/platform";
import { curveAllocator, defineGame, defineProduct, type GradeDeclaration } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { declaredSpec } from "../../application/catalog.ts";
import type { ItemsDeps } from "../../application/deps.ts";
import { previewLadder, resetLadder, saveLadder } from "../../application/edit-ladders.ts";
import { codeLadder, gradingOf } from "../../application/ladders.ts";
import type { LadderRow, LadderStore } from "../../application/ports.ts";
import { ITEMS_ERRORS } from "../../contract/errors.ts";
import {
  buriedBy,
  checkLadder,
  type LadderGrade,
  missingCurveGrades,
  PENDING_LADDER,
  resolveFitting,
  staleReasons,
  tallyPreview,
  valuesOf,
} from "../../domain/ladders.ts";
import { catalogOf } from "../../domain/products.ts";
import { card, catalog } from "../fixtures/specs.ts";

const none = new Set<string>();
const grade = (id: string, groups: LadderGrade["groups"] = [[{ attribute: "cost", op: "EXISTS" }]]): LadderGrade => ({
  id,
  title: id,
  groups,
});

describe("checkLadder", () => {
  test("counts values as assembly does: EQ / CONTAINS 1, IN their length, RANGE / LENGTH 2, EXISTS 0", () => {
    expect(valuesOf({ attribute: "a", op: "EXISTS" })).toBe(0);
    expect(valuesOf({ attribute: "a", op: "EQ", value: 1 })).toBe(1);
    expect(valuesOf({ attribute: "a", op: "NOT_IN", value: [1, 2, 3] })).toBe(3);
    expect(valuesOf({ attribute: "a", op: "LENGTH", value: { min: 1 } })).toBe(2);
  });

  test("limits come first and list every limit broken", () => {
    const many = Array.from({ length: 51 }, (_, i) => grade(`g${i}`));
    expect(checkLadder(catalog, card, many, none)).toMatchObject({
      ok: false,
      problem: { code: "GRADE_LIMIT_EXCEEDED", issues: [{ path: ["grades"] }] },
    });
    const wide = grade("w", [
      ...Array.from({ length: 9 }, () => [{ attribute: "cost", op: "EXISTS" as const }]),
      Array.from({ length: 21 }, () => ({ attribute: "cost", op: "EXISTS" as const })),
    ]);
    const check = checkLadder(catalog, card, [wide, grade("PENDING")], none);
    expect(check).toMatchObject({
      ok: false,
      problem: {
        code: "GRADE_LIMIT_EXCEEDED",
        issues: [{ path: ["grades", 0, "groups"] }, { path: ["grades", 0, "groups", 9] }],
      },
    });
    const values = Array.from({ length: 11 }, (_, i) =>
      grade(`v${i}`, [[{ attribute: "cost", op: "IN", value: Array.from({ length: 200 }, (_, k) => k) }]]),
    );
    expect(checkLadder(catalog, card, values, none)).toMatchObject({
      ok: false,
      problem: {
        code: "GRADE_LIMIT_EXCEEDED",
        issues: [{ path: ["grades"], message: expect.stringContaining("2200") }],
      },
    });
  });

  test("reserved ids, then shape and conditions with their pointers, then tombstones", () => {
    expect(checkLadder(catalog, card, [grade("ok"), grade("UNGRADED")], none)).toMatchObject({
      ok: false,
      problem: { code: "GRADE_ID_RESERVED", issues: [{ path: ["grades", 1, "id"] }] },
    });
    const shape = checkLadder(
      catalog,
      card,
      [
        grade("-bad"),
        grade("dup"),
        { ...grade("dup"), title: " " },
        grade("empty", []),
        grade("cond", [
          [{ attribute: "cost", op: "EXISTS" }],
          [
            { attribute: "rarity", op: "EQ", value: "SSR" },
            { attribute: "nope", op: "EXISTS" },
            { attribute: "cost", op: "CONTAINS", value: 1 },
          ],
        ]),
      ],
      none,
    );
    expect(shape.ok).toBe(false);
    if (shape.ok) return;
    expect(shape.problem.code).toBe("GRADE_LADDER_INVALID");
    expect(shape.problem.issues.map((i) => [i.path.join("/"), i.code])).toEqual([
      ["grades/0/id", "NOT_ALLOWED"],
      ["grades/2/id", "DUPLICATE"],
      ["grades/2/title", "REQUIRED"],
      ["grades/3/groups", "REQUIRED"],
      ["grades/4/groups/1/0/value", "NOT_ALLOWED"],
      ["grades/4/groups/1/1/attribute", "UNKNOWN_ATTRIBUTE"],
      ["grades/4/groups/1/2/op", "NOT_ALLOWED"],
    ]);
    expect(checkLadder(catalog, card, [grade("a"), grade("old")], new Set(["old"]))).toMatchObject({
      ok: false,
      problem: { code: "GRADE_ID_TOMBSTONED", issues: [{ path: ["grades", 1, "id"] }] },
    });
  });

  test("a ladder that passes resolves; an empty group holds for every item", () => {
    const check = checkLadder(
      catalog,
      card,
      [grade("all", [[]]), grade("deck", [[{ attribute: "cost", op: "EQ", value: 1 }]])],
      none,
    );
    expect(check).toMatchObject({ ok: true, resolved: [{ id: "all", groups: [[]] }, { id: "deck" }] });
  });
});

test("tombstones: ids of the old rules in neither the new rules nor the code default; curves name kept grades", () => {
  expect(buriedBy(["a", "b", "c", "b"], ["a"], ["c"])).toEqual(["b"]);
  expect(missingCurveGrades([grade("a")], ["a", "b", "b", "c"])).toEqual(["b", "c"]);
});

test("a runtime ladder the code no longer fits resolves to nothing, with the reasons", () => {
  const stale = [
    grade("x", [
      [
        { attribute: "cost", op: "EXISTS" },
        { attribute: "gone", op: "EXISTS" },
      ],
    ]),
  ];
  expect(resolveFitting(catalog, card, stale)).toBeNull();
  expect(staleReasons(catalog, card, stale)).toEqual([expect.stringMatching(/^档位 x 第 1 组第 2 条：.*gone/)]);
  expect(staleReasons(catalog, card, [grade("y")])).toEqual([]);
  expect(gradingOf(catalog, card, { source: "RUNTIME", invalid: false, grades: stale })).toBe(PENDING_LADDER);
  expect(gradingOf(catalog, card, { source: "RUNTIME", invalid: true, grades: [grade("y")] })).toBe(PENDING_LADDER);
  expect(gradingOf(catalog, card, { source: "RUNTIME", invalid: false, grades: [grade("y")] })).toMatchObject([
    { id: "y" },
  ]);
  expect(() => gradingOf(catalog, card, { source: "CODE", invalid: false, grades: stale })).toThrow(/no longer fits/);
});

test("the preview tally: tried grades, then the old ones, then others held before; UNGRADED apart", () => {
  const tally = tallyPreview(
    [
      { before: "epic", after: "cheap", count: 2 },
      { before: "UNGRADED", after: "cheap", count: 1 },
      { before: "PENDING", after: "UNGRADED", count: 4 },
      { before: "rare", after: "rare", count: 3 },
    ],
    ["epic", "rare"],
    ["cheap", "rare"],
  );
  expect(tally).toEqual({
    grades: [
      { id: "cheap", before_count: 0, after_count: 3 },
      { id: "rare", before_count: 3, after_count: 3 },
      { id: "epic", before_count: 2, after_count: 0 },
      { id: "PENDING", before_count: 4, after_count: 0 },
    ],
    ungraded: { before_count: 1, after_count: 4 },
  });
});

// ---- use cases on in-memory stores -------------------------------------------------------------------------------

const DEFAULTS: readonly GradeDeclaration[] = [
  { id: "top", title: "顶", groups: [[{ attribute: "cost", op: "RANGE", value: { min: 8 } }]] },
];
const cardDeclaration = defineProduct({
  id: "card",
  title: "卡",
  attributes: [
    { name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true },
    { name: "cost", title: "费用", type: "INTEGER", required: false, source: "GIVEN" },
  ],
  title_attribute: "name",
  media: { content: ["image/png"] },
  default_grades: DEFAULTS,
});
const game = defineGame({
  id: "g",
  title: "游戏",
  products: [cardDeclaration],
  jobs: [],
  allocators: [
    curveAllocator({
      id: "curve",
      title: "曲线",
      description: "曲线",
      curve: { product: "card", initial: [{ key: "k", match: { grade: "top" } }], cycle: [] },
    }),
  ],
});
const errors = createErrorRegistry([...PLATFORM_ERRORS, ...ITEMS_ERRORS]);

function world(options: { active?: boolean; grading?: boolean; row?: Partial<LadderRow>; tombstones?: string[] } = {}) {
  const code = codeLadder("g", cardDeclaration);
  let row: LadderRow = {
    ...code,
    code_digest: code.digest,
    invalid: false,
    revision: 0,
    updated_at: null,
    ...options.row,
  };
  const buried = new Set(options.tombstones ?? []);
  const audit: AuditEntry[] = [];
  const regraded: unknown[] = [];
  const spec = { ...declaredSpec(cardDeclaration), active: options.active ?? true, grading: options.grading ?? true };
  const ladders: Partial<LadderStore> = {
    read: async () => row,
    lockUpdate: async () => row,
    tombstones: async () => new Map([["card", [...buried].sort()]]),
    bury: async (_tx, _g, _p, ids) => {
      for (const id of ids) buried.add(id);
    },
    write: async (_tx, next) => {
      row = { ...row, ...next, invalid: false, revision: row.revision + 1, updated_at: new Date(0) };
      return row;
    },
    preview: async () => ({ pairs: [{ before: "top", after: "UNGRADED", count: 2 }], samples: [] }),
  };
  const deps = {
    registry: { games: [game], game: () => game, errors } as FrozenRegistry,
    errors,
    catalogs: { game: () => game, load: async () => catalogOf("g", [spec]) },
    ladders,
    items: {
      regradeProduct: async (_tx: Tx, _g: string, _p: string, grades: unknown) => {
        regraded.push(grades);
        return 0;
      },
      records: async () => [],
    },
    audit: { record: async (_tx: Tx, entry: AuditEntry) => void audit.push(entry) },
  } as unknown as ItemsDeps;
  const tag = () => etagOf(row.revision, row.digest, row.code_digest);
  return { deps, audit, regraded, buried, tag, current: () => row };
}

const tx = {} as Tx;
const codeOf = async (work: Promise<unknown>) =>
  work.then(
    () => "ok",
    (error: unknown) => {
      if (error instanceof AppError) return error.code;
      throw error;
    },
  );
const top = DEFAULTS[0] as GradeDeclaration;
const cheap = { id: "cheap", title: "便宜", groups: [[{ attribute: "cost", op: "RANGE", value: { max: 2 } }]] };
/** Saves with the current tag unless `ifMatch` is given (null: no header). */
const save = (w: ReturnType<typeof world>, grades: readonly unknown[], ifMatch?: string | null) =>
  saveLadder(tx, w.deps, "g", "card", {
    ifMatch: ifMatch === undefined ? w.tag() : (ifMatch ?? undefined),
    grades: grades as never,
  });

describe("save (L3)", () => {
  test("If-Match is required and must be current; the product must be active", async () => {
    const w = world();
    expect(await codeOf(save(w, [top, cheap], null))).toBe("PRECONDITION_REQUIRED");
    expect(await codeOf(save(w, [top, cheap], '"old"'))).toBe("PRECONDITION_FAILED");
    expect(await codeOf(save(world({ active: false }), [top]))).toBe("PRODUCT_FROZEN");
    expect(w.regraded).toEqual([]);
  });

  test("a curve's grade must stay; a code default id comes back even when buried", async () => {
    expect(await codeOf(save(world(), [cheap]))).toBe("GRADE_REFERENCED_BY_CURVE");
    expect(await codeOf(save(world({ tombstones: ["cheap"] }), [top, cheap]))).toBe("GRADE_ID_TOMBSTONED");
    const w = world({ tombstones: ["top", "old"] });
    const { view } = await save(w, [top, cheap]);
    expect(view).toMatchObject({ source: "RUNTIME", revision: 1, tombstones: ["old", "top"] });
  });

  test("writes RUNTIME, buries runtime ids it drops, regrades with the resolved ladder, audits before and after", async () => {
    const w = world();
    const first = await save(w, [top, cheap]);
    expect(first.etag).toBe(w.tag());
    expect(first.view.actions).toEqual({ save: { allowed: true }, reset: { allowed: true } });
    await save(w, [top]);
    expect([...w.buried]).toEqual(["cheap"]);
    expect(w.regraded).toHaveLength(2);
    expect(w.regraded[1]).toMatchObject([{ id: "top" }]);
    expect(w.audit.map((a) => a.action)).toEqual(["GRADE_LADDER_SAVE", "GRADE_LADDER_SAVE"]);
    expect(w.audit[1]).toMatchObject({
      object: { kind: "GRADE_LADDER", id: "card", name: "卡" },
      before: { source: "RUNTIME", grades: [{ id: "top" }, { id: "cheap" }], tombstones: [] },
      after: { source: "RUNTIME", grades: [{ id: "top" }], tombstones: ["cheap"] },
    });
  });
});

describe("reset (L4)", () => {
  test("409 without an override; back to the code default with its digest; buries runtime ids", async () => {
    const w = world();
    expect(await codeOf(resetLadder(tx, w.deps, "g", "card", w.tag()))).toBe("GRADE_LADDER_NOT_OVERRIDDEN");
    await save(w, [top, cheap]);
    const { view } = await resetLadder(tx, w.deps, "g", "card", w.tag());
    expect(view).toMatchObject({ source: "CODE", grades: [{ id: "top" }], tombstones: ["cheap"] });
    expect(w.current().digest).toBe(codeLadder("g", cardDeclaration).digest);
    expect(w.audit.map((a) => a.action)).toEqual(["GRADE_LADDER_SAVE", "GRADE_LADDER_RESET"]);
  });
});

describe("preview (L5)", () => {
  test("the same checks as the save, then the tally of the one statement; nothing written", async () => {
    const w = world();
    expect(await codeOf(previewLadder(tx, w.deps, "g", "card", { grades: [cheap] as never, sample_limit: 5 }))).toBe(
      "GRADE_REFERENCED_BY_CURVE",
    );
    const preview = await previewLadder(tx, w.deps, "g", "card", { grades: [top] as never, sample_limit: 5 });
    expect(preview).toEqual({
      grades: [{ id: "top", before_count: 2, after_count: 0 }],
      ungraded: { before_count: 0, after_count: 2 },
      changed_samples: [],
    });
    expect(w.regraded).toEqual([]);
    expect(w.current().revision).toBe(0);
  });
});

describe("grading disabled", () => {
  test("runtime rules cannot turn grading back on", () => {
    expect(
      gradingOf(catalog, { ...card, grading: false }, { source: "RUNTIME", invalid: true, grades: DEFAULTS }),
    ).toEqual([]);
  });

  test("saving a ladder refuses a product without code opt in", async () => {
    expect(await codeOf(save(world({ grading: false }), [top]))).toBe("GRADE_NOT_ENABLED");
  });
});
