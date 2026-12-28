import type { components } from "@erp4/api-types";
import type { RJSFSchema } from "@rjsf/utils";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { evidenceParam, uiSchemaOf } from "../src/components/params-form/params-form.tsx";
import { buysImages, productsOf, reselectTypes } from "../src/pages/jobs/job-evidence.tsx";
import { page } from "./fixtures.ts";
import {
  evidence,
  evidenceId,
  IMAGE_CHILDREN,
  IMAGE_JOB_TYPES,
  PAINT,
  PAINT_JOB,
  PICK,
  SELECT,
  TREE_EVIDENCE,
} from "./image-fixtures.ts";
import { CARD_LADDER, CARD_ROWS, EMPTY_LADDER } from "./item-fixtures.ts";
import { CARD_LAB_JOB_TYPES, DRAW_ATTEMPTS, DRAW_JOB, jobId } from "./job-fixtures.ts";
import { problem, server } from "./msw.ts";
import { renderApp } from "./render.tsx";

const ALL_TYPES = page([...CARD_LAB_JOB_TYPES.items, ...IMAGE_JOB_TYPES.items]);
const JOBS = [DRAW_JOB, PAINT_JOB, ...IMAGE_CHILDREN];

/** Every M1 query, every J3 body (check or submit), and what the check answers. */
const evidenceQueries: URLSearchParams[] = [];
const checks: { type: string; params: Record<string, unknown> }[] = [];
let checkAnswer: () => Response = () => HttpResponse.json({ ok: true });
let paint = PAINT_JOB;

beforeEach(() => {
  evidenceQueries.length = 0;
  checks.length = 0;
  checkAnswer = () => HttpResponse.json({ ok: true });
  paint = PAINT_JOB;
  // Fake timers that still follow the clock: the check delay and the 2-second poll are jumped over.
  vi.useFakeTimers({ shouldAdvanceTime: true });
  server.use(
    http.get("/api/games/card-lab/audio-settings", () =>
      HttpResponse.json(
        {
          revision: 0,
          sfx: { provider: null, default_model: null },
          music: { provider: null, default_model: null },
          voice: { provider: null, default_model: null },
          providers: [],
          models: [],
        } satisfies components["schemas"]["AudioSettings"],
        { headers: { ETag: '"a-0"' } },
      ),
    ),
    http.get("/api/games/card-lab/text-settings", () =>
      HttpResponse.json(
        {
          revision: 0,
          provider: null,
          default_model: null,
          providers: [],
        } satisfies components["schemas"]["TextSettings"],
        { headers: { ETag: '"t-0"' } },
      ),
    ),
    http.get("/api/games/card-lab/job-types", () => HttpResponse.json(ALL_TYPES)),
    http.get("/api/games/card-lab/presets", () => HttpResponse.json(page([]))),
    http.get("/api/games/card-lab/grade-ladders/:productId", ({ params }) =>
      HttpResponse.json(params.productId === "card" ? CARD_LADDER : EMPTY_LADDER(String(params.productId))),
    ),
    http.get("/api/games/card-lab/jobs", ({ request }) => {
      const root = new URL(request.url).searchParams.get("root_job_id");
      return HttpResponse.json(page(root === jobId(80) ? [paint, ...IMAGE_CHILDREN] : root ? [] : [paint]));
    }),
    http.get("/api/games/card-lab/jobs/:id", ({ params }) => {
      const found = params.id === paint.id ? paint : JOBS.find((entry) => entry.id === params.id);
      return found ? HttpResponse.json(found) : problem(404, "NOT_FOUND", "Job 不存在");
    }),
    http.get("/api/games/card-lab/jobs/:id/attempts", () => HttpResponse.json(DRAW_ATTEMPTS)),
    http.post(/\/api\/games\/card-lab\/items:search$/, () => HttpResponse.json({ ...page(CARD_ROWS), page_size: 200 })),
    http.get("/api/games/card-lab/image-evidence", ({ request }) => {
      const query = new URL(request.url).searchParams;
      evidenceQueries.push(query);
      const ids = query.getAll("id");
      const jobs = query.getAll("job_id");
      const root = query.get("root_job_id");
      const all = [evidence(3, 90, 90), ...TREE_EVIDENCE.items];
      const shown = all.filter(
        (e) =>
          (ids.length === 0 || ids.includes(e.id)) &&
          (jobs.length === 0 || jobs.includes(e.job_id)) &&
          (root === null || e.root_job_id === root),
      );
      return HttpResponse.json({ ...page(shown), page_size: Number(query.get("page_size") ?? 50) });
    }),
    http.post("/api/games/card-lab/jobs", async ({ request }) => {
      checks.push((await request.json()) as (typeof checks)[number]);
      return checkAnswer();
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
});

const passCheckDelay = () => act(() => vi.advanceTimersByTimeAsync(450));
const drawer = async () => within(await screen.findByRole("dialog"));

test("x-ref EVIDENCE fields get the evidence picker; evidenceParam fills the first evidence parameter", () => {
  const noWidget = () => null;
  const props = {
    formData: {},
    onChange: () => {},
    onSubmit: () => {},
    serverErrors: [],
    refWidgets: { ITEM: noWidget, GRADE: noWidget, IMAGE_EVIDENCE: noWidget },
    enumTitles: {},
    paramTitles: {},
    disabled: false,
    children: null,
  };
  type Ui = Record<string, { "ui:widget"?: string; items?: { "ui:widget"?: string } }>;
  const single = uiSchemaOf({ ...props, schema: PICK.params_schema as RJSFSchema }) as Ui;
  expect(single.evidence?.["ui:widget"]).toBe("evidenceRef");
  const many = uiSchemaOf({ ...props, schema: SELECT.params_schema as RJSFSchema }) as Ui;
  expect(many.evidence?.items?.["ui:widget"]).toBe("evidenceRef");

  expect(evidenceParam(PICK.params_schema as RJSFSchema, "e1")).toEqual({ evidence: "e1" });
  expect(evidenceParam(SELECT.params_schema as RJSFSchema, "e1")).toEqual({ evidence: ["e1"] });
  expect(evidenceParam(PAINT.params_schema as RJSFSchema, "e1")).toBeNull();
  // The types that buy images, and those that pick evidence again for a product.
  expect(buysImages("card_lab.art_draw", ALL_TYPES.items)).toBe(true);
  expect(buysImages("card_lab.card_draw", ALL_TYPES.items)).toBe(false);
  expect(reselectTypes(ALL_TYPES.items, "card").map((t) => t.type)).toEqual(["card_lab.art_pick"]);
  expect(reselectTypes(ALL_TYPES.items, null).map((t) => t.type)).toEqual([
    "card_lab.art_pick",
    "card_lab.combo_select",
  ]);
});

test("the evidence picker lists live evidence, narrows to a Job tree and fills in the chosen id", async () => {
  renderApp("/games/card-lab/production/new?type=%22card_lab.art_pick%22");
  // The field's label names the picker's button (rjsf associates it by id).
  const field = await screen.findByRole("button", { name: /候选图证据/ });
  expect(field.textContent).toBe("选择证据");
  fireEvent.click(field);
  const dialog = within((await screen.findByText("选择候选图证据")).closest("[role=dialog]") as HTMLElement);
  const grid = within(await dialog.findByRole("region", { name: "可选的证据" }));
  expect(grid.getAllByRole("img").map((img) => img.getAttribute("src"))).toEqual([
    `/api/games/card-lab/image-evidence/${evidenceId(3)}/content`,
    `/api/games/card-lab/image-evidence/${evidenceId(2)}/content`,
    `/api/games/card-lab/image-evidence/${evidenceId(1)}/content`,
  ]);
  expect(evidenceQueries.at(-1)?.get("page_size")).toBe("24");

  fireEvent.change(dialog.getByRole("searchbox", { name: "按根 Job 筛选" }), { target: { value: jobId(80) } });
  fireEvent.keyDown(dialog.getByRole("searchbox", { name: "按根 Job 筛选" }), { key: "Enter", keyCode: 13 });
  await waitFor(() => expect(evidenceQueries.at(-1)?.get("root_job_id")).toBe(jobId(80)));
  await waitFor(() => expect(grid.queryByLabelText(`证据 ${evidenceId(3).slice(-6)}`)).toBeNull());

  fireEvent.click(grid.getByLabelText(`证据 ${evidenceId(2).slice(-6)}`));
  // The chosen evidence is read back by id and shown in the field.
  await waitFor(() => expect(evidenceQueries.some((q) => q.getAll("id").includes(evidenceId(2)))).toBe(true));
  const params = within(screen.getByRole("group", { name: "参数" }));
  expect(await params.findByText(`证据 ${evidenceId(2).slice(-6)}`)).toBeDefined();
  expect(params.getByRole("button", { name: /候选图证据/ }).textContent).toMatch(/^更 ?换$/);
  await passCheckDelay();
  await waitFor(() => expect(checks.at(-1)?.params).toEqual({ evidence: evidenceId(2) }));
});

test("chosen evidence that has expired says so", async () => {
  renderApp(`/games/card-lab/production/new?type=%22card_lab.art_pick%22&evidence=%22${evidenceId(9)}%22`);
  expect(await screen.findByText(`证据 ${evidenceId(9).slice(-6)} 已过期或不存在`)).toBeDefined();
});

test("a Job that buys images shows its tree's evidence; 用它重选 opens 新建生产 with the evidence prefilled", async () => {
  const router = renderApp(`/games/card-lab/jobs?open=%22job%3A${jobId(80)}%22`);
  const detail = await drawer();
  const candidates = within(await detail.findByRole("list", { name: "候选图" }));
  expect(candidates.getAllByRole("listitem")).toHaveLength(2);
  const query = evidenceQueries.find((q) => q.has("root_job_id"));
  expect(query?.get("root_job_id")).toBe(jobId(80));
  expect(candidates.getAllByRole("img")[0]?.getAttribute("src")).toBe(
    `/api/games/card-lab/image-evidence/${evidenceId(2)}/content`,
  );

  fireEvent.click(candidates.getAllByRole("button", { name: "用它重选" })[1] as HTMLElement);
  await waitFor(() => expect(router.state.location.pathname).toBe("/games/card-lab/production/new"));
  expect(router.state.location.search).toEqual({ type: "card_lab.art_pick", evidence: evidenceId(1) });
  await passCheckDelay();
  await waitFor(() =>
    expect(checks.at(-1)).toEqual({ type: "card_lab.art_pick", params: { evidence: evidenceId(1) } }),
  );
});

test("an image child shows only its own evidence; a Job that buys no images has no candidates", async () => {
  renderApp(`/games/card-lab/jobs?open=%22job%3A${jobId(81)}%22`);
  const detail = await drawer();
  const candidates = within(await detail.findByRole("list", { name: "候选图" }));
  await waitFor(() => expect(candidates.getAllByRole("listitem")).toHaveLength(1));
  expect(evidenceQueries.at(-1)?.getAll("job_id")).toEqual([jobId(81)]);
  // Its root makes cards: card_lab.art_pick picks again.
  expect(candidates.getByRole("button", { name: "用它重选" })).toBeDefined();
});

test("a running image Job polls its evidence every 2 seconds", async () => {
  paint = { ...PAINT_JOB, state: "RUNNING", finished_at: null };
  renderApp(`/games/card-lab/jobs?open=%22job%3A${jobId(80)}%22`);
  await (await drawer()).findByRole("list", { name: "候选图" });
  const before = evidenceQueries.filter((q) => q.has("root_job_id")).length;
  await act(() => vi.advanceTimersByTimeAsync(2100));
  await waitFor(() => expect(evidenceQueries.filter((q) => q.has("root_job_id")).length).toBeGreaterThan(before));
});

test("a non-image Job has no candidate section", async () => {
  renderApp(`/games/card-lab/jobs?open=%22job%3A${DRAW_JOB.id}%22`);
  const detail = await drawer();
  expect(await detail.findByRole("region", { name: "产出" })).toBeDefined();
  expect(detail.queryByRole("region", { name: "候选图" })).toBeNull();
});

test("an array evidence parameter is prefilled with the one piece", async () => {
  renderApp(`/games/card-lab/production/new?type=%22card_lab.combo_select%22&evidence=%22${evidenceId(1)}%22`);
  await passCheckDelay();
  await waitFor(() =>
    expect(checks.at(-1)).toEqual({ type: "card_lab.combo_select", params: { evidence: [evidenceId(1)] } }),
  );
});

test("a type without an evidence parameter cannot pick evidence again", async () => {
  renderApp(`/games/card-lab/production/new?type=%22card_lab.art_draw%22&evidence=%22${evidenceId(1)}%22`);
  expect(await screen.findByText("「画一张卡面」不能凭证据重选")).toBeDefined();
});

test("IMAGE_PROVIDER_NOT_SET from the check links to the image provider setting", async () => {
  checkAnswer = () => problem(422, "IMAGE_PROVIDER_NOT_SET", "本游戏还没有设置生图供应商");
  const router = renderApp("/games/card-lab/production/new?type=%22card_lab.art_draw%22");
  fireEvent.change(await screen.findByLabelText(/提示词/), { target: { value: "火焰龙" } });
  await passCheckDelay();
  expect(await screen.findByText("本游戏还没有设置生图供应商")).toBeDefined();
  const link = screen.getByRole("link", { name: "去设置生图供应商" });
  expect(link.getAttribute("href")).toBe("/games/card-lab/operators#image-provider");
  server.use(
    http.get("/api/games/card-lab/image-settings", () =>
      HttpResponse.json(
        { provider: null, default_model: null, revision: 0, providers: [] },
        { headers: { ETag: '"0"' } },
      ),
    ),
  );
  fireEvent.click(link);
  const guard = within(await screen.findByRole("dialog"));
  expect(guard.getByText("离开当前配置？")).toBeDefined();
  fireEvent.click(guard.getByRole("button", { name: "确认离开" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/games/card-lab/operators"));
  expect(router.state.location.hash).toBe("image-provider");
  expect(await screen.findByRole("region", { name: "生图供应商" })).toBeDefined();
});

test("IMAGE_PROVIDER_NOT_SET on submit shows the same guidance", async () => {
  checkAnswer = () => problem(422, "IMAGE_PROVIDER_NOT_SET", "本游戏还没有设置生图供应商");
  renderApp("/games/card-lab/production/new?type=%22card_lab.art_draw%22");
  fireEvent.change(await screen.findByLabelText(/提示词/), { target: { value: "火焰龙" } });
  fireEvent.click(screen.getByRole("button", { name: "立即生产" }));
  expect(await screen.findByRole("link", { name: "去设置生图供应商" })).toBeDefined();
});

test("the drawer's Job tree nests children under their parents and marks the shown Job", async () => {
  renderApp(`/games/card-lab/jobs?open=%22job%3A${jobId(81)}%22`);
  const detail = await drawer();
  const tree = await detail.findByRole("table", { name: "Job 树" });
  const keys = () =>
    [...tree.querySelectorAll("tbody tr[data-row-key]")].map((row) => row.getAttribute("data-row-key"));
  // The internal image child is hidden until asked for; the shown Job always stays.
  expect(keys()).toEqual([jobId(80), jobId(81)]);
  fireEvent.click(detail.getByRole("checkbox", { name: "显示内部子 Job（1 个）" }));
  await waitFor(() => expect(keys()).toEqual([jobId(80), jobId(81), jobId(82)]));
  const rows = [...tree.querySelectorAll("tbody tr[data-row-key]")];
  expect(rows.map((row) => row.className.match(/ant-table-row-level-(\d)/)?.[1])).toEqual(["0", "1", "1"]);
  expect(rows[1]?.getAttribute("aria-current")).toBe("true");
  expect(within(rows[1] as HTMLElement).getByText("当前")).toBeDefined();
  expect(within(rows[0] as HTMLElement).queryByText("当前")).toBeNull();
});

test("product-less image jobs can collect evidence through registered product jobs", () => {
  const source = { ...PICK, type: "example.source_from_evidence", product_ids: ["source_artwork"] };
  const scratch = { ...PAINT, type: "images.custom", product_ids: [] };
  const types = [source, scratch];
  expect(reselectTypes(types, productsOf("images.custom", types))).toEqual([source]);
  expect(reselectTypes(types, ["card"])).toEqual([]);
});
