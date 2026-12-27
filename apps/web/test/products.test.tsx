import type { components } from "@erp4/api-types";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { beforeEach, expect, test } from "vitest";
import { page } from "./fixtures.ts";
import { CARD_LADDER, CARD_ROWS, COUNTS_BY_GRADE, COUNTS_BY_PRODUCT, EMPTY_LADDER } from "./item-fixtures.ts";
import { problem, server } from "./msw.ts";
import { renderApp } from "./render.tsx";

const COUNT = /\/api\/games\/card-lab\/items:count$/;
const counted: Record<string, unknown>[] = [];
/** 可编辑的卡牌阶梯：运行时保存过一次，所以能回到代码默认；有一个 id 是墓碑。 */
const EDITABLE: components["schemas"]["GradeLadder"] = {
  ...CARD_LADDER,
  source: "RUNTIME",
  revision: 2,
  tombstones: ["legend"],
  code_default: CARD_LADDER.grades,
  actions: { save: { allowed: true }, reset: { allowed: true } },
};
let ladder: typeof EDITABLE = EDITABLE;
let etag = '"v1"';
const LADDER_PATH = "/api/games/card-lab/grade-ladders/card";

beforeEach(() => {
  counted.length = 0;
  ladder = EDITABLE;
  etag = '"v1"';
  server.use(
    http.post(COUNT, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      counted.push(body);
      return HttpResponse.json(
        body.group_by === "PRODUCT"
          ? COUNTS_BY_PRODUCT
          : { ...COUNTS_BY_GRADE, groups: [...COUNTS_BY_GRADE.groups, { key: "UNGRADED", count: 28 }] },
      );
    }),
    http.get("/api/games/card-lab/grade-ladders/:productId", ({ params }) =>
      HttpResponse.json(params.productId === "card" ? ladder : EMPTY_LADDER(String(params.productId)), {
        headers: { ETag: etag },
      }),
    ),
  );
});

test("the products list carries each product's item count from one count request", async () => {
  renderApp("/games/card-lab/products");
  expect(await screen.findByText("31 件")).toBeDefined();
  expect(screen.getByText("4 件")).toBeDefined();
  expect(screen.getByText("主卡、辅卡")).toBeDefined();
  expect(counted).toEqual([{ group_by: "PRODUCT" }]);
  fireEvent.click(screen.getByText("卡片"));
  expect(await screen.findByRole("region", { name: "卡片视图" })).toBeDefined();
});

test("a product's drawer shows its ladder in words, top to bottom, with every grade's item count", async () => {
  const router = renderApp("/games/card-lab/products");
  fireEvent.click(await screen.findByText("卡", { selector: "strong" }));
  await waitFor(() => expect(router.state.location.search).toEqual({ open: "product:card" }));
  const ladder = within(await screen.findByRole("region", { name: "档位阶梯" }));
  expect(await ladder.findByText("攻击 ≥ 15")).toBeDefined();
  expect(ladder.getByText("运行时设置")).toBeDefined();
  const text = ladder.getByText("挑战").closest(".ant-card")?.parentElement?.textContent ?? "";
  expect(text.indexOf("挑战")).toBeLessThan(text.indexOf("休闲"));
  expect(text.indexOf("休闲")).toBeLessThan(text.indexOf("入门"));
  await waitFor(() => expect(ladder.getAllByText("1 件")).toHaveLength(3));
  expect(ladder.getByText("28 件")).toBeDefined();
  expect(counted).toContainEqual({ group_by: "GRADE", product_id: "card" });
  // A grade's count links to the item library filtered by it.
  expect(ladder.getAllByRole("link", { name: "1 件" })[0]?.getAttribute("href")).toContain("grade=");
  expect(within(screen.getByRole("region", { name: "属性" })).getByText("稀有度")).toBeDefined();
});

test("j moves through the products and Enter opens the highlighted one", async () => {
  const router = renderApp("/games/card-lab/products");
  await screen.findByText("31 件");
  fireEvent.keyDown(document.body, { key: "j" });
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "j" });
  expect(document.activeElement?.getAttribute("data-row-key")).toBe("combo");
  expect(document.querySelector("tr[aria-selected=true]")?.getAttribute("data-row-key")).toBe("combo");
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Enter" });
  await waitFor(() => expect(router.state.location.search).toEqual({ open: "product:combo" }));
});

// ── 编辑阶梯（ADR-0023 §4，L3–L5）──────────────────────────────────────────────────────────────────────────────

/** 打开卡牌产品的抽屉并进入阶梯编辑器。 */
async function openEditor() {
  renderApp('/games/card-lab/products?open="product:card"');
  const section = within(await screen.findByRole("region", { name: "档位阶梯" }));
  fireEvent.click(await section.findByRole("button", { name: "编辑" }));
  await section.findByRole("button", { name: /添加档位/ });
  return section;
}

/** 点一个先确认的按钮（Popconfirm），再点确认框里同名的按钮。 */
async function confirm(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
  await waitFor(() => expect(screen.getAllByRole("button", { name })).toHaveLength(2));
  const buttons = screen.getAllByRole("button", { name });
  fireEvent.click(buttons[buttons.length - 1] as HTMLElement);
}

test("编辑 follows actions.save and 回到默认 follows actions.reset, the reason on hover", async () => {
  ladder = {
    ...EDITABLE,
    source: "CODE",
    actions: {
      save: { allowed: true },
      reset: { allowed: false, reason_code: "GRADE_LADDER_NOT_OVERRIDDEN", reason: "已是代码默认" },
    },
  };
  renderApp('/games/card-lab/products?open="product:card"');
  const section = within(await screen.findByRole("region", { name: "档位阶梯" }));
  expect((await section.findByRole("button", { name: "编辑" })).hasAttribute("disabled")).toBe(false);
  expect(section.getByRole("button", { name: "回到默认" }).hasAttribute("disabled")).toBe(true);
});

test("a new grade cannot reuse a tombstoned id; 试算 sends the edited ladder and shows old and new counts", async () => {
  const previews: unknown[] = [];
  server.use(
    http.post(`${LADDER_PATH}:preview`, async ({ request }) => {
      previews.push(await request.json());
      return HttpResponse.json({
        grades: [
          { id: "challenge", before_count: 1, after_count: 1 },
          { id: "casual", before_count: 1, after_count: 0 },
          { id: "starter", before_count: 1, after_count: 1 },
          { id: "epic", before_count: 0, after_count: 1 },
        ],
        ungraded: { before_count: 28, after_count: 28 },
        changed_samples: [{ item: CARD_ROWS[1], before: "casual", after: "epic" }],
      });
    }),
  );
  const section = await openEditor();
  expect(section.getByText("删除过的档位 id 不能复用：legend")).toBeDefined();
  fireEvent.click(section.getByRole("button", { name: /添加档位/ }));
  const added = within(section.getByRole("generic", { name: "第 4 档" }));
  fireEvent.change(added.getByRole("textbox", { name: "档位 id" }), { target: { value: "legend" } });
  expect(added.getByText("这个 id 删除过，不能复用")).toBeDefined();
  expect(section.getByRole("button", { name: "试算" }).hasAttribute("disabled")).toBe(true);
  fireEvent.change(added.getByRole("textbox", { name: "档位 id" }), { target: { value: "epic" } });
  fireEvent.change(added.getByRole("textbox", { name: "档位名称" }), { target: { value: "史诗" } });
  // 上移：阶梯有序，件取第一个满足的档位。
  fireEvent.click(added.getByRole("button", { name: "上移" }));
  fireEvent.click(section.getByRole("button", { name: "试算" }));
  const result = within(await screen.findByRole("region", { name: "试算结果" }));
  expect(previews).toHaveLength(1);
  const sent = previews[0] as { grades: { id: string; title: string; groups: unknown[] }[] };
  expect(sent.grades.map((grade) => grade.id)).toEqual(["challenge", "casual", "epic", "starter"]);
  expect(sent.grades[2]).toEqual({ id: "epic", title: "史诗", groups: [] });
  expect(sent.grades[0]?.groups).toEqual(CARD_LADDER.grades[0]?.groups);
  expect(result.getByText("未分级")).toBeDefined();
  expect(result.getByText("−1")).toBeDefined();
  expect(result.getByText("water-31-2：休闲 → 史诗")).toBeDefined();
});

test("保存 sends If-Match; a refused save points at the title field and the condition it is about", async () => {
  const saves: { body: unknown; ifMatch: string | null }[] = [];
  server.use(
    http.put(LADDER_PATH, async ({ request }) => {
      saves.push({ body: await request.json(), ifMatch: request.headers.get("If-Match") });
      return HttpResponse.json(
        {
          type: "about:blank",
          title: "档位阶梯不成立",
          status: 422,
          code: "GRADE_LADDER_INVALID",
          request_id: "test-request",
          errors: [
            { pointer: "/grades/0/title", code: "TOO_LONG", message: "名称太长" },
            { pointer: "/grades/1/groups/0/0/value", code: "NOT_ALLOWED", message: "稀有度没有这个取值" },
          ],
        },
        { status: 422, headers: { "Content-Type": "application/problem+json" } },
      );
    }),
  );
  const section = await openEditor();
  await confirm("保存");
  expect(await section.findByText("档位阶梯不成立")).toBeDefined();
  expect(saves[0]?.ifMatch).toBe('"v1"');
  const first = within(section.getByRole("generic", { name: "第 1 档" }));
  expect(first.getByText("名称太长")).toBeDefined();
  expect(first.getByRole("textbox", { name: "档位名称" }).closest(".ant-input-status-error")).not.toBeNull();
  const second = section.getByRole("generic", { name: "第 2 档" });
  expect(within(second).getByText("第 1 组第 1 个条件：稀有度没有这个取值")).toBeDefined();
  expect(second.querySelectorAll(".rule.queryBuilder-invalid")).toHaveLength(1);
});

test("a save after someone else's (412) asks to reload; reloading starts over from the reread ladder", async () => {
  server.use(http.put(LADDER_PATH, () => problem(412, "PRECONDITION_FAILED", "对象已被修改")));
  const section = await openEditor();
  fireEvent.change(
    within(section.getByRole("generic", { name: "第 1 档" })).getByRole("textbox", { name: "档位名称" }),
    {
      target: { value: "挑战（改）" },
    },
  );
  await confirm("保存");
  expect(await section.findByText("阶梯已被修改（别处保存过，或代码默认变了）")).toBeDefined();
  ladder = { ...EDITABLE, grades: [{ ...EDITABLE.grades[0], title: "高手" } as components["schemas"]["Grade"]] };
  etag = '"v2"';
  fireEvent.click(section.getByRole("button", { name: "重新加载" }));
  // 编辑器重开了：每次重新查找卡片。
  await waitFor(() => {
    const first = within(section.getByRole("generic", { name: "第 1 档" }));
    expect((first.getByRole("textbox", { name: "档位名称" }) as HTMLInputElement).value).toBe("高手");
  });
  expect(section.queryByRole("generic", { name: "第 2 档" })).toBeNull();
});

test("a saved ladder leaves the editor and is read again with its new ETag", async () => {
  let saved = false;
  server.use(
    http.put(LADDER_PATH, async ({ request }) => {
      const body = (await request.json()) as { grades: components["schemas"]["Grade"][] };
      ladder = { ...EDITABLE, grades: body.grades };
      etag = '"v2"';
      saved = true;
      return HttpResponse.json(ladder, { headers: { ETag: etag } });
    }),
  );
  const section = await openEditor();
  fireEvent.click(
    within(section.getByRole("generic", { name: "第 3 档" })).getByRole("button", { name: "删除这一档" }),
  );
  await confirm("保存");
  await waitFor(() => expect(saved).toBe(true));
  expect(await section.findByRole("button", { name: "编辑" })).toBeDefined();
  await waitFor(() => expect(section.queryByText("入门")).toBeNull());
  expect(section.getByText("挑战")).toBeDefined();
});

test("回到默认 deletes the runtime ladder under If-Match", async () => {
  const resets: (string | null)[] = [];
  server.use(
    http.delete(LADDER_PATH, ({ request }) => {
      resets.push(request.headers.get("If-Match"));
      ladder = { ...EDITABLE, source: "CODE", actions: { ...EDITABLE.actions, reset: { allowed: false } } };
      return HttpResponse.json(ladder);
    }),
  );
  renderApp('/games/card-lab/products?open="product:card"');
  const section = within(await screen.findByRole("region", { name: "档位阶梯" }));
  await section.findByRole("button", { name: "回到默认" });
  await confirm("回到默认");
  await waitFor(() => expect(resets).toEqual(['"v1"']));
  expect(await section.findByText("代码默认")).toBeDefined();
});

test("a runtime ladder broken by a code change shows its configuration problem: items are 待判定", async () => {
  server.use(
    http.get("/api/games/card-lab/config-issues", () =>
      HttpResponse.json(
        page([
          {
            code: "GRADE_LADDER_INVALID",
            title: "运行时档位阶梯失效",
            detail: "产品「卡」的件待判定：属性 power 已不存在",
            object: { kind: "GRADE_LADDER", id: "card", name: "卡" },
          },
        ]),
      ),
    ),
  );
  renderApp('/games/card-lab/products?open="product:card"');
  const section = within(await screen.findByRole("region", { name: "档位阶梯" }));
  expect(await section.findByText("运行时档位阶梯失效")).toBeDefined();
  expect(section.getByText("产品「卡」的件待判定：属性 power 已不存在")).toBeDefined();
});

const PLAN_ENTRY: components["schemas"]["ProductPlanEntry"] = {
  product_id: "card",
  kind: "IMPACT",
  renamed_to: null,
  attribute_renames: [],
  recheck: false,
  changes: [
    {
      category: "IMPACT",
      path: "attributes.faction",
      before: null,
      after: { title: "阵营", required: true, source: "GIVEN" },
    },
  ],
  impact: { items: 31, noncompliant: 5, samples: [{ item_id: "i-1", codes: ["REQUIRED:faction"] }] },
  job_id: null,
  digest: "digest-1",
};

test("the pending changes sit above the list; confirming needs the product typed again and sends the digest and backfill", async () => {
  let body: unknown;
  server.use(
    http.get("/api/games/card-lab/product-plan", () => HttpResponse.json({ entries: [PLAN_ENTRY], computed_at: null })),
    http.post("/api/games/card-lab/products/card\\:apply", async ({ request }) => {
      body = await request.json();
      return HttpResponse.json({ id: "j1" }, { status: 202 });
    }),
  );
  renderApp("/games/card-lab/products");
  expect(await screen.findByText("31 件，5 件不合规")).toBeDefined();
  fireEvent.click(screen.getByText("确认…"));
  const ok = await screen.findByRole("button", { name: /确认并执行/ });
  expect((ok as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("回填 阵营"), { target: { value: "A" } });
  fireEvent.change(screen.getByLabelText("再输入一遍产品 id"), { target: { value: "card" } });
  await waitFor(() => expect((ok as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(ok);
  await waitFor(() => expect(body).toEqual({ plan_digest: "digest-1", backfill: { faction: "A" } }));
});

test("removing an attribute says that its values go and the items stay", async () => {
  const removed = { category: "IMPACT", path: "attributes.old", before: { name: "old", title: "旧标记" }, after: null };
  server.use(
    http.get("/api/games/card-lab/product-plan", () =>
      HttpResponse.json({ entries: [{ ...PLAN_ENTRY, changes: [removed] }], computed_at: null }),
    ),
  );
  renderApp("/games/card-lab/products");
  fireEvent.click(await screen.findByText("确认…"));
  expect(await screen.findByText(/删掉的属性「旧标记」会从全部件上清除/)).toBeDefined();
});

test("a refusal with holders is shown in the dialog as the problem's title", async () => {
  server.use(
    http.get("/api/games/card-lab/product-plan", () => HttpResponse.json({ entries: [PLAN_ENTRY], computed_at: null })),
    http.post("/api/games/card-lab/products/card\\:apply", () =>
      problem(409, "PRODUCT_APPLY_BLOCKED", "产品还有东西挂着，不能执行变更"),
    ),
  );
  renderApp("/games/card-lab/products");
  fireEvent.click(await screen.findByText("确认…"));
  fireEvent.change(await screen.findByLabelText("再输入一遍产品 id"), { target: { value: "card" } });
  fireEvent.click(screen.getByRole("button", { name: /确认并执行/ }));
  expect(await screen.findByText("产品还有东西挂着，不能执行变更")).toBeDefined();
});

test("a confirmation already running disables its button", async () => {
  server.use(
    http.get("/api/games/card-lab/product-plan", () =>
      HttpResponse.json({ entries: [{ ...PLAN_ENTRY, job_id: "j1" }], computed_at: null }),
    ),
  );
  renderApp("/games/card-lab/products");
  expect(((await screen.findByText("执行中")).closest("button") as HTMLButtonElement).disabled).toBe(true);
});

test("a product without grading shows no ladder editor", async () => {
  renderApp("/games/card-lab/products?open=product:deck");
  expect(await screen.findByRole("region", { name: "属性" })).toBeDefined();
  await waitFor(() => expect(screen.queryByRole("region", { name: "档位阶梯" })).toBeNull());
  expect(screen.queryByRole("button", { name: "编辑阶梯" })).toBeNull();
});
