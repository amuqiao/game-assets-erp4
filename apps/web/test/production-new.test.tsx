import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { page } from "./fixtures.ts";
import { CARD_LADDER, CARD_ROWS, COMBO_ITEM, EMPTY_LADDER, itemId } from "./item-fixtures.ts";
import { CARD_LAB_JOB_TYPES, COMBO_MAKE, DRAW_JOB, FAILED_JOB, jobId, PRESETS } from "./job-fixtures.ts";
import { server } from "./msw.ts";
import { renderApp } from "./render.tsx";

const SEARCH = /\/api\/games\/card-lab\/items:search$/;

interface Sent {
  readonly validateOnly: boolean;
  readonly key: string | null;
  readonly body: { type: string; params: Record<string, unknown> };
}
const sent: Sent[] = [];
/** What the check answers: nothing wrong, or a problem. */
let checkAnswer: () => Response = () => HttpResponse.json({ ok: true });
let submitAnswer: () => Promise<Response> = async () => HttpResponse.json(DRAW_JOB, { status: 202 });

beforeEach(() => {
  sent.length = 0;
  checkAnswer = () => HttpResponse.json({ ok: true });
  submitAnswer = async () => HttpResponse.json(DRAW_JOB, { status: 202 });
  // Fake timers that still follow the clock: the 400 ms check delay is jumped over, never waited for.
  vi.useFakeTimers({ shouldAdvanceTime: true });
  server.use(
    http.get("/api/games/card-lab/job-types", () => HttpResponse.json(CARD_LAB_JOB_TYPES)),
    http.get("/api/games/card-lab/presets", () => HttpResponse.json(PRESETS)),
    http.get("/api/games/card-lab/grade-ladders/:productId", ({ params }) =>
      HttpResponse.json(params.productId === "card" ? CARD_LADDER : EMPTY_LADDER(String(params.productId))),
    ),
    http.get("/api/games/card-lab/jobs/:id", ({ params }) =>
      HttpResponse.json(params.id === FAILED_JOB.id ? FAILED_JOB : DRAW_JOB),
    ),
    http.get("/api/games/card-lab/jobs", () => HttpResponse.json(page([DRAW_JOB]))),
    http.post(SEARCH, async ({ request }) => {
      const body = (await request.json()) as { id?: string[] };
      const rows = body.id ? CARD_ROWS.filter((row) => body.id?.includes(row.id)) : CARD_ROWS;
      return HttpResponse.json({ ...page(rows), page_size: 24 });
    }),
    http.post("/api/games/card-lab/jobs", async ({ request }) => {
      const validateOnly = new URL(request.url).searchParams.get("validate_only") === "true";
      sent.push({
        validateOnly,
        key: request.headers.get("Idempotency-Key"),
        body: (await request.json()) as Sent["body"],
      });
      return validateOnly ? checkAnswer() : submitAnswer();
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
});

const checks = () => sent.filter((entry) => entry.validateOnly);
const submits = () => sent.filter((entry) => !entry.validateOnly);
const form = () => within(screen.getByRole("group", { name: "参数" }));
/** Jumps over the check delay and lets its answer arrive. */
const passCheckDelay = () => act(() => vi.advanceTimersByTimeAsync(450));

test("a product lists only the public Job types that make it, then their presets", async () => {
  const router = renderApp("/games/card-lab/production/new");
  const types = within(await screen.findByRole("region", { name: "生产方式" }));
  // card_lab.card_draw makes cards; the batch makes them through its child type; the internal type and card_lab.combo_make are absent.
  expect(types.getByText("抽卡")).toBeDefined();
  expect(types.getByText("批量抽卡")).toBeDefined();
  expect(types.queryByText("组合两张卡")).toBeNull();
  expect(types.queryByText("清扫")).toBeNull();
  expect(within(screen.getByRole("region", { name: "预设" })).getByText("按元素抽卡")).toBeDefined();

  fireEvent.click(types.getByRole("button", { name: "抽卡" }));
  fireEvent.change(await screen.findByLabelText("种子"), { target: { value: "123" } });
  fireEvent.click(within(screen.getByRole("navigation", { name: "产品目录" })).getByRole("button", { name: "组合" }));
  const leave = within(await screen.findByRole("dialog"));
  expect(leave.getByText("离开当前配置？")).toBeDefined();
  fireEvent.click(leave.getByRole("button", { name: "确认离开" }));
  const nextTypes = within(await screen.findByRole("region", { name: "生产方式" }));
  expect(await nextTypes.findByText("组合两张卡")).toBeDefined();
  expect(nextTypes.queryByText("抽卡")).toBeNull();
  expect(screen.queryByRole("region", { name: "预设" })).toBeNull();
  await waitFor(() => expect(router.state.location.search).toEqual({ product: "combo" }));
  expect(screen.queryByRole("group", { name: "参数" })).toBeNull();
  expect(submits()).toHaveLength(0);
});

test("a preset prefills the form and leaves its fill keys to the user; enums show their words", async () => {
  const router = renderApp("/games/card-lab/production/new");
  fireEvent.click(await screen.findByText("按元素抽卡"));
  await waitFor(() =>
    expect(router.state.location.search).toEqual({
      product: "card",
      type: "card_lab.card_draw",
      preset: "draw_element",
    }),
  );
  expect(await screen.findByText("来自预设「按元素抽卡」")).toBeDefined();
  expect((form().getByLabelText("张数") as HTMLInputElement).value).toBe("5");
  expect(screen.getByText("这个预设留给你填写：元素")).toBeDefined();
  // The reserved parameters carry platform words; `preference` its declared titles.
  expect(form().getByText("偏好")).toBeDefined();
  expect(form().getByText("目标档位")).toBeDefined();
  expect(form().getByText("最强优先")).toBeDefined();
  // A prefilled form is checked at once.
  await passCheckDelay();
  // rjsf fills the schema's defaults (`preference`); the preset's values win over them.
  await waitFor(() =>
    expect(checks().at(-1)?.body).toEqual({
      type: "card_lab.card_draw",
      params: { count: 5, preference: "strongest" },
    }),
  );
  expect(await screen.findByText("参数检查通过")).toBeDefined();
});

test("the server's field errors land on the fields they point at", async () => {
  checkAnswer = () =>
    HttpResponse.json(
      {
        type: "about:blank",
        title: "参数不成立",
        status: 422,
        code: "VALIDATION_FAILED",
        request_id: "r",
        errors: [{ pointer: "/params/seed", code: "OUT_OF_RANGE", message: "这个种子已被占用" }],
      },
      { status: 422, headers: { "Content-Type": "application/problem+json" } },
    );
  renderApp('/games/card-lab/production/new?type="card_lab.card_draw"');
  const seed = await screen.findByLabelText("种子");
  fireEvent.change(seed, { target: { value: "7" } });
  expect(checks()).toHaveLength(0);
  await passCheckDelay();
  expect(await form().findByText("这个种子已被占用")).toBeDefined();
  expect(checks().at(-1)?.body.params).toMatchObject({ seed: 7 });
  expect(screen.getByText("参数有问题，见标出的字段")).toBeDefined();
});

test("Ajv hints show in Chinese while typing, and a form with missing fields does not submit", async () => {
  renderApp('/games/card-lab/production/new?product="combo"&type="card_lab.combo_make"');
  const title = await screen.findByLabelText(/名称/);
  fireEvent.change(title, { target: { value: "迷雾" } });
  expect((await form().findAllByText("必填")).length).toBe(2);
  fireEvent.click(screen.getByRole("button", { name: "立即生产" }));
  await passCheckDelay();
  expect(submits()).toHaveLength(0);
});

test("an item reference is picked from the product's thumbnails", async () => {
  renderApp('/games/card-lab/production/new?product="combo"&type="card_lab.combo_make"');
  await screen.findByRole("group", { name: "参数" });
  // The field's label names the picker's button (rjsf associates it by id).
  fireEvent.click(await form().findByRole("button", { name: /主卡/ }));
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.click(await dialog.findByText("water-31-2"));
  expect(await form().findByText("water-31-2")).toBeDefined();
  expect(form().getByRole("button", { name: /主卡/ }).textContent).toMatch(/^更 ?换$/);
});

test("submitting sends one request under the form's idempotency key and opens the Job in 生产记录", async () => {
  let release: () => void = () => {};
  submitAnswer = () =>
    new Promise((resolve) => {
      release = () => resolve(HttpResponse.json(DRAW_JOB, { status: 202 }));
    });
  const router = renderApp('/games/card-lab/production/new?type="card_lab.card_draw"&preset="draw_five"');
  const button = await screen.findByRole("button", { name: "立即生产" });
  // A double click: the second lands before the first re-renders the form.
  fireEvent.click(button);
  fireEvent.click(button);
  await waitFor(() => expect(submits()).toHaveLength(1));
  fireEvent.click(button);
  await passCheckDelay();
  expect(submits()).toHaveLength(1);
  const [first] = submits();
  expect(first?.key).toMatch(/^[0-9a-f-]{36}$/);
  expect(first?.body).toEqual({ type: "card_lab.card_draw", params: { seed: 1, count: 5, preference: "strongest" } });
  release();
  await waitFor(() => expect(router.state.location.pathname).toBe("/games/card-lab/jobs"));
  expect(router.state.location.search).toEqual({ open: `job:${DRAW_JOB.id}` });
});

test("以此参数再生产 prefills the form from the Job", async () => {
  renderApp(`/games/card-lab/production/new?type="card_lab.combo_make"&from_job="${jobId(5)}"`);
  expect(((await screen.findByLabelText(/名称/)) as HTMLInputElement).value).toBe("迷雾");
  expect(
    within(screen.getByRole("navigation", { name: "产品目录" }))
      .getByRole("button", { name: "组合" })
      .getAttribute("aria-current"),
  ).toBe("page");
});

test("a blank form is not checked until a field is edited (filling in defaults is not an edit)", async () => {
  renderApp('/games/card-lab/production/new?type="card_lab.card_draw"');
  await screen.findByLabelText("种子");
  await passCheckDelay();
  expect(checks()).toHaveLength(0);
  fireEvent.change(screen.getByLabelText("种子"), { target: { value: "3" } });
  await passCheckDelay();
  await waitFor(() => expect(checks()).toHaveLength(1));
});

test("a preset's check leaves the field it left empty unmarked until the user edits or submits", async () => {
  checkAnswer = () =>
    HttpResponse.json(
      {
        type: "about:blank",
        title: "参数不成立",
        status: 422,
        code: "VALIDATION_FAILED",
        request_id: "r",
        errors: [{ pointer: "/params/element", code: "REQUIRED", message: "请选一种元素" }],
      },
      { status: 422, headers: { "Content-Type": "application/problem+json" } },
    );
  renderApp('/games/card-lab/production/new?type="card_lab.card_draw"&preset="draw_element"');
  await screen.findByLabelText("张数");
  await passCheckDelay();
  // The preset names the field to fill; the check does not mark it red before the user has touched anything.
  expect(await screen.findByText(/这个预设留给你填写/)).toBeDefined();
  await waitFor(() => expect(checks().length).toBeGreaterThan(0));
  expect(form().queryByText("请选一种元素")).toBeNull();
  expect(screen.queryByText("参数有问题，见标出的字段")).toBeNull();
  // Submitting marks it (the form's own check, before any request).
  fireEvent.click(screen.getByRole("button", { name: "立即生产" }));
  expect(
    await form().findByText(/元素/, { selector: ".ant-form-item-explain-error, .ant-form-item-explain-error *" }),
  ).toBeDefined();
});

const DRAFT = "erp4:job-draft:card-lab:card_lab.card_draw";
const LAST = "erp4:job-params:card-lab:card_lab.card_draw";
const stored = (key: string) => JSON.parse(localStorage.getItem(key) ?? "null") as unknown;
const fieldValue = async (label: string) => ((await screen.findByLabelText(label)) as HTMLInputElement).value;

test("an unsubmitted form is kept as the type's draft and restored when the form opens again", async () => {
  renderApp('/games/card-lab/production/new?type="card_lab.card_draw"');
  fireEvent.change(await screen.findByLabelText("种子"), { target: { value: "7" } });
  expect(stored(DRAFT)).toMatchObject({ seed: 7, count: 1 });
  cleanup();

  renderApp('/games/card-lab/production/new?type="card_lab.card_draw"');
  expect(await fieldValue("种子")).toBe("7");
  expect(screen.getByText("已恢复上次未提交的草稿")).toBeDefined();
  // A draft is checked at once, like a prefilled form.
  await passCheckDelay();
  await waitFor(() => expect(checks().at(-1)?.body.params).toMatchObject({ seed: 7 }));
});

test("the URL's prefill comes before the draft, the draft before the last parameters", async () => {
  localStorage.setItem(DRAFT, JSON.stringify({ seed: 7, count: 2 }));
  localStorage.setItem(LAST, JSON.stringify({ seed: 3, count: 4 }));
  renderApp('/games/card-lab/production/new?type="card_lab.card_draw"&preset="draw_five"');
  expect(await fieldValue("张数")).toBe("5");
  expect(screen.queryByText("已恢复上次未提交的草稿")).toBeNull();
  cleanup();

  renderApp('/games/card-lab/production/new?type="card_lab.card_draw"');
  expect(await fieldValue("张数")).toBe("2");
  fireEvent.click(screen.getByRole("button", { name: "丢弃草稿" }));
  expect(await fieldValue("张数")).toBe("4");
  expect(await fieldValue("种子")).toBe("3");
  expect(screen.getByText("已填入上次提交的参数")).toBeDefined();
  expect(localStorage.getItem(DRAFT)).toBeNull();
  cleanup();

  renderApp('/games/card-lab/production/new?type="card_lab.card_draw"');
  expect(await fieldValue("张数")).toBe("4");
  expect(screen.getByText("已填入上次提交的参数")).toBeDefined();
});

test("a successful submit remembers the parameters as the last ones and drops the draft", async () => {
  localStorage.setItem(DRAFT, JSON.stringify({ seed: 9, count: 3 }));
  const router = renderApp('/games/card-lab/production/new?type="card_lab.card_draw"');
  expect(await fieldValue("种子")).toBe("9");
  fireEvent.click(screen.getByRole("button", { name: "立即生产" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/games/card-lab/jobs"));
  expect(submits().at(-1)?.body.params).toMatchObject({ seed: 9, count: 3 });
  expect(stored(LAST)).toEqual(submits().at(-1)?.body.params);
  expect(localStorage.getItem(DRAFT)).toBeNull();
});

test("a failed submit keeps the draft and remembers nothing", async () => {
  submitAnswer = async () =>
    HttpResponse.json(
      { type: "about:blank", title: "额度不足", status: 409, code: "QUOTA", request_id: "r", errors: [] },
      { status: 409, headers: { "Content-Type": "application/problem+json" } },
    );
  localStorage.setItem(DRAFT, JSON.stringify({ seed: 9, count: 3 }));
  renderApp('/games/card-lab/production/new?type="card_lab.card_draw"');
  expect(await fieldValue("种子")).toBe("9");
  fireEvent.click(screen.getByRole("button", { name: "立即生产" }));
  expect(await screen.findByText("额度不足")).toBeDefined();
  expect(stored(DRAFT)).toEqual({ seed: 9, count: 3 });
  expect(localStorage.getItem(LAST)).toBeNull();
});

test("a broken draft or last parameters are dropped with a notice, and the form starts blank", async () => {
  localStorage.setItem(DRAFT, "{not json");
  localStorage.setItem(LAST, JSON.stringify(["not", "an", "object"]));
  renderApp('/games/card-lab/production/new?type="card_lab.card_draw"');
  expect(await screen.findByText("本机保存的「抽卡」草稿已损坏，已丢弃")).toBeDefined();
  expect(await screen.findByText("本机保存的「抽卡」上次参数已损坏，已丢弃")).toBeDefined();
  expect(localStorage.getItem(DRAFT)).toBeNull();
  expect(localStorage.getItem(LAST)).toBeNull();
  expect(await fieldValue("种子")).toBe("");
  expect(await fieldValue("张数")).toBe("1");
});

test("an item action binds the exact item and direct source and refuses a missing source", async () => {
  const { itemAction, actionParams } = await import("../src/lib/item-action.ts");
  const action = { product: "combo", input: "original", sources: ["lead"] };
  expect(
    itemAction({ ...COMBO_MAKE, params_schema: { ...COMBO_MAKE.params_schema, "x-item-action": action } }),
  ).toEqual(action);
  expect(actionParams(action, COMBO_ITEM)).toEqual({ original: COMBO_ITEM.id, lead: itemId(1) });
  expect(actionParams(action, { ...COMBO_ITEM, sources: [] })).toBeNull();
});
test("preflight uses the original and submission seed and invalidates the previous pass on edit", async () => {
  const combo = {
    ...COMBO_MAKE,
    params_schema: {
      ...COMBO_MAKE.params_schema,
      properties: {
        ...(COMBO_MAKE.params_schema.properties as Record<string, unknown>),
        seed: { type: "integer", title: "种子" },
      },
      "x-preflight": { tool: "check", input: "lead", bytes: "content", fields: ["title", "seed"] },
    },
  };
  const calls: Record<string, unknown>[] = [];
  server.use(
    http.get("/api/games/card-lab/job-types", () => HttpResponse.json(page([combo]))),
    http.get("/api/games/card-lab/items/:id/content", () => new HttpResponse(new Uint8Array([1, 2, 3]))),
    http.post(/\/api\/games\/card-lab\/tools\/check:call$/, async ({ request }) => {
      const { input } = (await request.json()) as { input: Record<string, unknown> };
      calls.push(input);
      return HttpResponse.json({ output: { ok: input.title === "迷雾", summary: "检查结果" } });
    }),
  );
  renderApp(`/games/card-lab/production/new?type="card_lab.combo_make"&from_job="${jobId(5)}"`);
  const title = await screen.findByLabelText(/名称/);
  await passCheckDelay();
  await screen.findByText("生产预检通过");
  const btn = screen.getByRole("button", { name: "立即生产" }) as HTMLButtonElement;
  expect(btn.disabled).toBe(false);
  expect(calls[0]).toEqual({ title: "迷雾", content: "AQID", seed: expect.any(Number) });
  fireEvent.change(title, { target: { value: "另选" } });
  expect(btn.disabled).toBe(true);
  await passCheckDelay();
  await screen.findByText("生产要求冲突");
  expect(btn.disabled).toBe(true);
  fireEvent.change(title, { target: { value: "迷雾" } });
  await passCheckDelay();
  await screen.findByText("生产预检通过");
  fireEvent.click(btn);
  await waitFor(() => expect(submits()).toHaveLength(1));
  expect(submits()[0]?.body.params.seed).toBe(calls[0]?.seed);
});

test("an unknown product deep link does not silently choose another product", async () => {
  renderApp('/games/card-lab/production/new?product="missing"');
  expect(await screen.findByText("没有产品「missing」")).toBeDefined();
  expect(screen.queryByRole("group", { name: "参数" })).toBeNull();
});

test("a composite deep link requires a visible product choice instead of picking the first output", async () => {
  const multi = { ...CARD_LAB_JOB_TYPES.items[0], product_ids: ["card", "combo"] };
  server.use(http.get("/api/games/card-lab/job-types", () => HttpResponse.json(page([multi]))));
  renderApp('/games/card-lab/production/new?type="card_lab.card_draw"');
  expect(await screen.findByText("请选择这次生产的目标产品")).toBeDefined();
  expect(screen.queryByRole("group", { name: "参数" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "组合" }));
  expect(await screen.findByLabelText("种子")).toBeDefined();
  expect(
    within(screen.getByRole("navigation", { name: "产品目录" }))
      .getByRole("button", { name: "组合" })
      .getAttribute("aria-current"),
  ).toBe("page");
});
