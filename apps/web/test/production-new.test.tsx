import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ProductionFlowNode } from "../src/components/production/production-flow-types.ts";
import { page } from "./fixtures.ts";
import { CARD, CARD_LADDER, CARD_ROWS, COMBO_ITEM, EMPTY_LADDER, itemId } from "./item-fixtures.ts";
import {
  CARD_LAB_JOB_TYPES,
  COMBO_MAKE,
  DRAW,
  DRAW_BATCH,
  DRAW_JOB,
  FAILED_JOB,
  jobId,
  PRESETS,
} from "./job-fixtures.ts";
import { server } from "./msw.ts";
import { renderApp } from "./render.tsx";

vi.mock("../src/components/production/production-flow-graph.tsx", () => ({
  default: ({ nodes, onSelect }: { nodes: readonly ProductionFlowNode[]; onSelect: (key: string) => void }) => (
    <div>
      {nodes.map((node) => (
        <button key={node.key} type="button" aria-label={node.title} onClick={() => onSelect(node.key)}>
          {node.title}
          {node.paid ? <span>可能付费</span> : null}
          {node.summary}
        </button>
      ))}
    </div>
  ),
}));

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

test("a declared method switches exact Jobs and distinguishes calibration from related production", async () => {
  const method = {
    purpose: "PREFERRED",
    entry_type: DRAW.type,
    batch_type: DRAW_BATCH.type,
    primary_product_id: "card",
  } as const;
  const calibration = {
    ...DRAW,
    title: "试色",
    type: "card_lab.palette",
    production_method: { ...method, entry_type: "card_lab.palette", purpose: "CALIBRATION", batch_type: null },
  };
  const related = {
    ...COMBO_MAKE,
    product_ids: ["combo", "card"],
    production_method: { ...method, entry_type: COMBO_MAKE.type, primary_product_id: "combo", batch_type: null },
  };
  server.use(
    http.get("/api/games/card-lab/job-types", () =>
      HttpResponse.json(
        page([
          { ...DRAW, production_method: method },
          { ...DRAW_BATCH, production_method: method },
          calibration,
          related,
        ]),
      ),
    ),
  );
  const router = renderApp("/games/card-lab/production/new?product=card");
  const list = within(await screen.findByRole("region", { name: "生产方式" }));
  expect(list.queryByText("批量抽卡")).toBeNull();
  expect(list.getByText("实验与标定")).toBeDefined();
  expect(list.getByText("关联生产")).toBeDefined();
  expect(list.getByRole("button", { name: "试色" })).toBeDefined();
  fireEvent.click(list.getByRole("button", { name: "抽卡" }));
  await waitFor(() => expect(router.state.location.search).toEqual({ product: "card", type: DRAW.type }));
  fireEvent.click(await screen.findByText("批量"));
  await waitFor(() => expect(router.state.location.search).toEqual({ product: "card", type: DRAW_BATCH.type }));
  const rail = within(await screen.findByRole("navigation", { name: "生产方式目录" }));
  expect(rail.getByRole("button", { name: "抽卡" }).getAttribute("aria-current")).toBe("step");
  expect(rail.queryByRole("button", { name: "批量抽卡" })).toBeNull();
  const seed = await screen.findByLabelText("起始种子");
  expect((seed as HTMLInputElement).value).toMatch(/^\d+$/);
  fireEvent.change(seed, { target: { value: "72" } });
  await passCheckDelay();
  await waitFor(() => expect(checks().at(-1)?.body).toMatchObject({ type: DRAW_BATCH.type, params: { seed: 72 } }));
  const switchMethod = () => fireEvent.click(rail.getByRole("button", { name: "试色" }));
  switchMethod();
  fireEvent.click(await screen.findByRole("button", { name: "继续配置" }));
  expect(await fieldValue("起始种子")).toBe("72");
  // jsdom 不播放退出动画，显式派发结束事件再验证关闭。
  const leaving = screen.getByRole("dialog");
  await waitFor(() => expect(leaving.classList.contains("ant-zoom-leave-active")).toBe(true));
  fireEvent.transitionEnd(leaving);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  switchMethod();
  fireEvent.click(await screen.findByRole("button", { name: "确认离开" }));
  await waitFor(() => expect(router.state.location.search).toEqual({ product: "card", type: calibration.type }));
  expect(stored(`erp4:job-draft:card-lab:${DRAW_BATCH.type}`)).toMatchObject({ seed: 72 });
  fireEvent.click(await screen.findByRole("link", { name: /选择生产方式/ }));
  expect(await screen.findByRole("region", { name: "生产方式" })).toBeDefined();
  expect(router.state.location.search).toEqual({ product: "card" });
  expect(submits()).toHaveLength(0);
});

test("discarding a design draft also resets local content controls to the actual defaults", async () => {
  const entry = {
    ...DRAW,
    params_schema: {
      type: "object",
      properties: {
        brief: { type: "object", "x-parameter-role": "ART_BRIEF", properties: { subject: { type: "string" } } },
        design: {
          type: "object",
          title: "美术设计",
          "x-parameter-role": "ART_DESIGN",
          properties: { title: { type: "string", title: "画名" } },
          required: ["title"],
        },
      },
    },
  };
  server.use(http.get("/api/games/card-lab/job-types", () => HttpResponse.json(page([entry]))));
  localStorage.setItem(DRAFT, JSON.stringify({ design: { title: "熊猫" } }));
  renderApp('/games/card-lab/production/new?type="card_lab.card_draw"');
  expect(await screen.findByDisplayValue("熊猫")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "丢弃草稿" }));
  expect(await screen.findByText("生成新创意")).toBeDefined();
  expect(screen.queryByText("使用已有美术设计")).toBeNull();
  expect(stored(DRAFT)).toBeNull();
  expect(submits()).toHaveLength(0);
});

test("an import-only product opens its own importer without making a Job", async () => {
  server.use(
    http.get("/api/games/card-lab/products", () => HttpResponse.json(page([{ ...CARD, importable: true }]))),
    http.get("/api/games/card-lab/job-types", () => HttpResponse.json(page([]))),
  );
  renderApp("/games/card-lab/production/new?product=card");
  fireEvent.click(await screen.findByRole("button", { name: `导入${CARD.title}` }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText(`导入${CARD.title}`)).toBeDefined();
  expect(dialog.getByText("文件")).toBeDefined();
  expect(submits()).toHaveLength(0);
});

test("the render picker only offers formal renders and a model change invalidates the saved image", async () => {
  const model = "00000000-0000-4000-8000-000000000001";
  const other = "00000000-0000-4000-8000-000000000002";
  const render = "00000000-0000-4000-8000-000000000003";
  const entry = {
    ...DRAW,
    params_schema: {
      type: "object",
      required: ["source", "image"],
      properties: {
        source: { type: "string", title: "模型", enum: [model, other] },
        image: { type: "string", title: "渲染结果", "x-parameter-role": "MODEL_RENDER", "x-model-field": "source" },
      },
    },
  };
  server.use(
    http.get("/api/games/card-lab/job-types", () => HttpResponse.json(page([entry]))),
    http.get("/api/games/card-lab/items/:id/renders", ({ params }) =>
      HttpResponse.json({
        ...page(
          params.id === model
            ? [
                {
                  id: render,
                  model_id: model,
                  name: "蓝色车身",
                  recipe: { purpose: "RENDER", pixel_width: 256, pixel_height: 128 },
                },
                { id: other, model_id: model, name: "低清预览", recipe: { purpose: "PREVIEW" } },
              ]
            : [],
        ),
        cover_id: null,
      }),
    ),
  );
  localStorage.setItem(DRAFT, JSON.stringify({ source: model }));
  renderApp('/games/card-lab/production/new?type="card_lab.card_draw"');
  fireEvent.click(await screen.findByRole("radio", { name: /蓝色车身/ }));
  expect(screen.queryByText("低清预览")).toBeNull();
  expect(stored(DRAFT)).toEqual({ source: model, image: render });
  fireEvent.mouseDown(screen.getByRole("combobox", { name: "模型" }));
  const option = await waitFor(() => {
    const node = document.querySelector(`.ant-select-item-option[title="${other}"]`);
    if (!node) throw Error("option missing");
    return node;
  });
  fireEvent.click(option);
  expect(await screen.findByText(/还没有正式渲染/)).toBeDefined();
  expect(screen.getByRole("link", { name: "打开模型详情" }).getAttribute("href")).toBe(
    `/games/card-lab/items/${other}`,
  );
  expect(stored(DRAFT)).toEqual({ source: other });
  expect(submits()).toHaveLength(0);
});
test("a cached contract cannot be silently upgraded by a default", async () => {
  const entry = {
    ...DRAW,
    params_schema: {
      type: "object",
      required: ["revision"],
      properties: {
        revision: { type: "string", title: "声音合同", "x-parameter-role": "CONTRACT_ACTIVATION", default: "current" },
      },
    },
  };
  server.use(http.get("/api/games/card-lab/job-types", () => HttpResponse.json(page([entry]))));
  localStorage.setItem(DRAFT, JSON.stringify({ revision: "old" }));
  renderApp('/games/card-lab/production/new?type="card_lab.card_draw"');
  expect(await screen.findByText(/合同已变更/)).toBeDefined();
  expect(screen.queryByDisplayValue("old")).toBeNull();
  expect(stored(DRAFT)).toEqual({ revision: "old" });
  fireEvent.click(screen.getByRole("button", { name: "核对后使用当前合同" }));
  expect(await screen.findByText("已关联当前合同")).toBeDefined();
  expect(stored(DRAFT)).toEqual({ revision: "current" });
  expect(submits()).toHaveLength(0);
});

test("capability matrix compares products and opens the exact method with its registered value", async () => {
  const entry = (job: typeof DRAW, product: string, values: string[]) => ({
    ...job,
    production_method: {
      primary_product_id: product,
      entry_type: job.type,
      batch_type: null,
      purpose: "STANDARD",
      axis: {
        key: "element",
        title: "元素",
        parameter: "element",
        values: values.map((value) => ({ value, title: value === "water" ? "水" : "火" })),
      },
    },
  });
  server.use(
    http.get("/api/games/card-lab/job-types", () =>
      HttpResponse.json(page([entry(DRAW, "card", ["fire", "water"]), entry(COMBO_MAKE, "combo", ["water"])])),
    ),
  );
  const router = renderApp("/games/card-lab/production/new");
  fireEvent.click(await screen.findByRole("button", { name: "生产能力" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText("组合两张卡")).toBeDefined();
  expect(dialog.queryByRole("button", { name: "组合两张卡 · 火" })).toBeNull();
  fireEvent.click(dialog.getByRole("button", { name: "抽卡 · 水" }));
  await waitFor(() => expect(router.state.location.search).toMatchObject({ type: DRAW.type, option: "water" }));
  await passCheckDelay();
  await waitFor(() => expect(checks().at(-1)?.body.params.element).toBe("water"));
  fireEvent.click(await screen.findByRole("button", { name: "查看编排" }));
  const workflow = within(await screen.findByRole("dialog"));
  expect(workflow.getByText("任务编排")).toBeDefined();
  const graph = within(await workflow.findByRole("region", { name: "生产流程图" }));
  fireEvent.click(await graph.findByRole("button", { name: "抽卡" }));
  const detail = within(await screen.findByRole("region", { name: "节点详情" }));
  expect(detail.getByText(DRAW.description)).toBeDefined();
});
test("an unregistered matrix value cannot reach the form", async () => {
  renderApp('/games/card-lab/production/new?type="card_lab.card_draw"&option="unknown"');
  expect(await screen.findByText("此生产方式不支持所选规格")).toBeDefined();
  expect(checks()).toHaveLength(0);
});

test("declared examples preview parameters and change the diagram without editing the form or producing", async () => {
  const root = {
    ...DRAW,
    execution: "ORCHESTRATED",
    steps: [{ key: "prepare", title: "准备参数" }],
    child_types: [COMBO_MAKE.type],
    examples: [
      {
        title: "完整制作",
        params: { seed: 13 },
        diagram: { edges: [{ source: "step:prepare", target: `child:${COMBO_MAKE.type}` }] },
      },
      { title: "仅参数示例", params: { seed: 24 } },
    ],
  };
  server.use(http.get("/api/games/card-lab/job-types", () => HttpResponse.json(page([root, COMBO_MAKE]))));
  renderApp('/games/card-lab/production/new?type="card_lab.card_draw"');
  const seed = await screen.findByLabelText("种子", { exact: true });
  fireEvent.change(seed, { target: { value: "321" } });
  fireEvent.click(screen.getByRole("button", { name: "查看编排" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByRole("tab", { name: "示例流程", selected: true })).toBeDefined();
  const graph = within(await dialog.findByRole("region", { name: "生产流程图" }));
  expect(await graph.findByRole("button", { name: "准备参数" })).toBeDefined();
  expect(graph.queryByRole("button", { name: "抽卡" })).toBeNull();
  fireEvent.click(graph.getByRole("button", { name: COMBO_MAKE.title }));
  expect(await graph.findByRole("region", { name: "节点详情" })).toBeDefined();
  fireEvent.click(dialog.getByText("示例参数"));
  expect(await dialog.findByText(/"seed": 13/)).toBeDefined();
  fireEvent.click(dialog.getByRole("radio", { name: "仅参数示例" }));
  const next = within(await dialog.findByRole("region", { name: "生产流程图" }));
  expect(next.queryByRole("region", { name: "节点详情" })).toBeNull();
  expect(next.getByRole("button", { name: "抽卡" })).toBeDefined();
  expect(dialog.getByText(/此示例只提供参数，图中展示登记调用关系/)).toBeDefined();
  expect(dialog.getByText(/"seed": 24/)).toBeDefined();
  expect((seed as HTMLInputElement).value).toBe("321");
  expect(submits()).toHaveLength(0);
});

test("switching a matrix selection to batch retains the selection and both drafts", async () => {
  const axis = {
    key: "element",
    title: "元素",
    parameter: "element",
    values: [
      { value: "water", title: "水" },
      { value: "fire", title: "火" },
    ],
  };
  const method = {
    primary_product_id: "card",
    entry_type: DRAW.type,
    batch_type: DRAW_BATCH.type,
    purpose: "STANDARD",
    axis,
  };
  const one = { ...DRAW, production_method: method };
  const batch = {
    ...DRAW_BATCH,
    production_method: method,
    params_schema: {
      ...DRAW_BATCH.params_schema,
      properties: {
        seed: { type: "integer", title: "起始种子" },
        element: { type: "string", title: "元素", enum: ["fire", "water"] },
      },
    },
  };
  server.use(http.get("/api/games/card-lab/job-types", () => HttpResponse.json(page([one, batch]))));
  localStorage.setItem(DRAFT, JSON.stringify({ seed: 9, count: 3 }));
  localStorage.setItem(
    "erp4:job-draft:card-lab:card_lab.card_draw_batch",
    JSON.stringify({ seed: 0, element: "fire" }),
  );
  const router = renderApp('/games/card-lab/production/new?type="card_lab.card_draw"&option="water"');
  await passCheckDelay();
  expect(await fieldValue("张数")).toBe("3");
  fireEvent.click(await screen.findByText("批量", { selector: ".ant-segmented-item-label" }));
  await waitFor(() => expect(router.state.location.search).toMatchObject({ type: DRAW_BATCH.type, option: "water" }));
  await passCheckDelay();
  await waitFor(() => expect(checks().at(-1)?.body.params).toMatchObject({ seed: 0, element: "water" }));
  fireEvent.click(await screen.findByText("单次", { selector: ".ant-segmented-item-label" }));
  expect(await fieldValue("张数")).toBe("3");
  const beforeDiscard = checks().length;
  fireEvent.click(await screen.findByRole("button", { name: "丢弃草稿" }));
  await passCheckDelay();
  await waitFor(() => expect(checks().length).toBeGreaterThan(beforeDiscard));
  expect(checks().at(-1)?.body.params).toMatchObject({ element: "water" });
  cleanup();
  localStorage.setItem(DRAFT, JSON.stringify({ seed: 9, count: 3, element: "fire" }));
  localStorage.setItem(
    "erp4:job-draft:card-lab:card_lab.card_draw_batch",
    JSON.stringify({ seed: 0, element: "water" }),
  );
  renderApp('/games/card-lab/production/new?type="card_lab.card_draw"');
  fireEvent.click(await screen.findByText("批量", { selector: ".ant-segmented-item-label" }));
  await passCheckDelay();
  await waitFor(() => expect(checks().at(-1)?.body.params).toMatchObject({ seed: 0, element: "water" }));
});

test("related directory links lead to the actual product and never count as direct jobs", async () => {
  const related = {
    ...COMBO_MAKE,
    production_method: {
      entry_type: COMBO_MAKE.type,
      primary_product_id: "combo",
      related_product_ids: ["card"],
      batch_type: null,
      purpose: "STANDARD",
    },
  };
  server.use(http.get("/api/games/card-lab/job-types", () => HttpResponse.json(page([related]))));
  const router = renderApp("/games/card-lab/production/new?product=card");
  const list = within(await screen.findByRole("region", { name: "生产方式" }));
  fireEvent.click(list.getByRole("button", { name: /组合 · 组合两张卡/ }));
  await waitFor(() => expect(router.state.location.search).toEqual({ product: "combo", type: COMBO_MAKE.type }));
});

test("registered routes expose copyable Job types without changing the selected method", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  const entry = {
    ...DRAW,
    production_method: {
      entry_type: DRAW.type,
      batch_type: null,
      primary_product_id: "card",
      purpose: "CALIBRATION",
      route: { code: "A3", family: "网格转换" },
      axis: {
        key: "element",
        title: "元素",
        parameter: "element",
        values: [{ value: "water", title: "水" }],
      },
    },
  };
  server.use(http.get("/api/games/card-lab/job-types", () => HttpResponse.json(page([entry]))));
  try {
    const router = renderApp("/games/card-lab/production/new?product=card");
    const list = within(await screen.findByRole("region", { name: "生产方式" }));
    expect(list.getByText("A3 · 网格转换")).toBeDefined();
    fireEvent.click(list.getByText(DRAW.type));
    expect(router.state.location.search).toEqual({ product: "card" });
    const copy = list.getByRole("button", { name: "复制类型键" });
    expect(copy.closest("button")?.parentElement?.closest("button")).toBeNull();
    fireEvent.click(copy);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(DRAW.type));
    expect(router.state.location.search).toEqual({ product: "card" });
    expect(submits()).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "生产能力" }));
    const capabilities = within(await screen.findByRole("dialog"));
    expect(capabilities.getByText("A3 · 网格转换")).toBeDefined();
    expect(capabilities.getByText(DRAW.type)).toBeDefined();
    fireEvent.click(capabilities.getByRole("button", { name: "抽卡 · 水" }));
    const rail = within(await screen.findByRole("navigation", { name: "生产方式目录" }));
    expect(rail.getByRole("button", { name: "A3 · 网格转换 · 抽卡" }).getAttribute("aria-current")).toBe("step");
    await waitFor(() => expect(router.state.location.search).toMatchObject({ product: "card", type: DRAW.type }));
    expect(submits()).toHaveLength(0);
  } finally {
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});

test("a server issue on a derived hidden input is explained above submission", async () => {
  const props = DRAW.params_schema.properties as Record<string, unknown>;
  const derived = {
    ...DRAW,
    params_schema: {
      ...DRAW.params_schema,
      properties: { ...props, origin: { type: "string", readOnly: true, title: "来源件" } },
    },
  };
  server.use(http.get("/api/games/card-lab/job-types", () => HttpResponse.json(page([derived]))));
  checkAnswer = () =>
    HttpResponse.json(
      {
        type: "about:blank",
        title: "参数不成立",
        status: 422,
        code: "VALIDATION_FAILED",
        request_id: "r",
        errors: [{ pointer: "/params/origin", code: "REF_NOT_FOUND", message: "图片来源不存在" }],
      },
      { status: 422, headers: { "Content-Type": "application/problem+json" } },
    );
  renderApp('/games/card-lab/production/new?type="card_lab.card_draw"');
  const seed = await screen.findByLabelText("种子");
  fireEvent.change(seed, { target: { value: "7" } });
  await passCheckDelay();
  expect(await screen.findByText("图片来源不存在")).toBeDefined();
  expect(screen.queryByText("参数有问题，见标出的字段")).toBeNull();
  expect(screen.queryByLabelText("来源件")).toBeNull();
});
