// 册编辑's two Job actions (ADR-0026 §3, §5): 自动分配 with the plan preview and its application, and 导出 with its
// files, problems and failures. The page body is given a height (jsdom lays nothing out) so the rows virtualize.
import type { components } from "@erp4/api-types";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ROW_HEIGHT } from "../src/pages/album-editor/slot-rows.tsx";
import { ALBUM_ID, albumCells, albumHead, cardItem, cellId, EXPORTERS, MIXED_FILL } from "./album-fixtures.ts";
import { page } from "./fixtures.ts";
import { CARD_LADDER, cardRow, itemId } from "./item-fixtures.ts";
import { job, jobId } from "./job-fixtures.ts";
import { problem, server } from "./msw.ts";
import { renderApp } from "./render.tsx";

type Schemas = components["schemas"];
type Job = Schemas["Job"];

const BASE = `/api/games/card-lab/albums/${ALBUM_ID}`;
const action = (name: string) => new RegExp(`/api/games/card-lab/albums/${ALBUM_ID}:${name}$`);
const EDITOR = `/games/card-lab/albums/${ALBUM_ID}`;
const PLAN_JOB = jobId(70);
const EXPORT_JOB = jobId(71);
const VIEW = 600;

interface Sent {
  readonly url: string;
  readonly ifMatch: string | null;
  readonly key: string | null;
  readonly body: unknown;
}

let head: { album: Schemas["Album"]; etag: string };
let cells: Schemas["AlbumCells"];
let cellReads = 0;
/** The Job J2 answers, by id; each read takes the next answer of the list (the last one repeats). */
let jobAnswers: Record<string, Job[]>;
let jobReads: Record<string, number>;
const writes: Sent[] = [];
const idReads: string[][] = [];
const scrolls: number[] = [];

const record = async (request: Request): Promise<Sent> => {
  const text = await request.text();
  const sent = {
    url: request.url,
    ifMatch: request.headers.get("If-Match"),
    key: request.headers.get("Idempotency-Key"),
    body: text ? JSON.parse(text) : null,
  };
  writes.push(sent);
  return sent;
};

const clientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
const scrollTo = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollTo");

const allocationJob = (state: Job["state"], result: unknown = null): Job =>
  job(70, {
    type: "albums.allocate",
    state,
    target: { kind: "ALBUM", id: ALBUM_ID, action: "allocate" },
    params: { album_id: ALBUM_ID, mode: "ALL" },
    result,
    finished_at: state === "RUNNING" ? null : "2026-11-29T02:40:01.300Z",
  });

/** A plan over `albumHead(3)` with MIXED_FILL: one of each kind, and an entry with both items null. */
const PLAN = {
  album_revision: 1,
  mode: "ALL",
  allocator: "card.curve",
  assignments: [
    { cell_id: cellId(0, 0), from_item_id: null, item_id: itemId(21), empty_reason: null },
    {
      cell_id: cellId(0, 1),
      from_item_id: null,
      item_id: null,
      empty_reason: { code: "CURVE_SHORT", message: "缺少入门档的卡" },
    },
    { cell_id: cellId(2, 0), from_item_id: itemId(10), item_id: itemId(20), empty_reason: null },
  ],
};

beforeEach(() => {
  head = { album: albumHead(3), etag: '"rev-1"' };
  cells = albumCells(head.album, MIXED_FILL, { export: { allowed: true } });
  cellReads = 0;
  jobAnswers = {};
  jobReads = {};
  writes.length = 0;
  idReads.length = 0;
  scrolls.length = 0;
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get(this: HTMLElement) {
      return this.hasAttribute("data-page-body") ? VIEW : 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, "scrollTo", {
    configurable: true,
    value(this: HTMLElement, options: ScrollToOptions) {
      const top = options.top ?? 0;
      scrolls.push(top);
      Object.defineProperty(this, "scrollTop", { configurable: true, writable: true, value: top });
      this.dispatchEvent(new Event("scroll"));
    },
  });
  server.use(
    http.get(`/api/games/card-lab/items/${itemId(10)}`, () => HttpResponse.json(cardItem(10))),
    http.get(BASE, () => HttpResponse.json(head.album, { headers: { ETag: head.etag } })),
    http.get(`${BASE}/cells`, () => {
      cellReads += 1;
      return HttpResponse.json(cells);
    }),
    http.get("/api/games/card-lab/grade-ladders/card", () => HttpResponse.json(CARD_LADDER)),
    http.post(new RegExp(`${BASE}/candidates:search$`), () => HttpResponse.json({ ...page([]), page_size: 5 })),
    http.get("/api/games/card-lab/jobs/:jobId", ({ params }) => {
      const id = String(params.jobId);
      const answers = jobAnswers[id];
      if (answers === undefined) return problem(404, "JOB_NOT_FOUND", "没有这个 Job");
      const read = jobReads[id] ?? 0;
      jobReads[id] = read + 1;
      return HttpResponse.json(answers[Math.min(read, answers.length - 1)]);
    }),
    http.post("/api/games/card-lab/items:search", async ({ request }) => {
      const body = (await request.json()) as { id: string[] };
      idReads.push(body.id);
      return HttpResponse.json(
        page(
          body.id.map((id) => {
            const n = Number(id.slice(-6));
            return cardRow(n, `card-${n}`, { element: "fire", rarity: "common", cost: 1, power: 1 });
          }),
        ),
      );
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  if (clientHeight) Object.defineProperty(HTMLElement.prototype, "clientHeight", clientHeight);
  if (scrollTo) Object.defineProperty(HTMLElement.prototype, "scrollTo", scrollTo);
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
});

const map = async () => within(await screen.findByRole("navigation", { name: "册位地图" }));
const rows = () => within(screen.getByRole("list", { name: "册位" }));
const planPanel = async () => within(await screen.findByRole("region", { name: "分配方案" }));
const exportPanel = async () => within(await screen.findByRole("region", { name: "导出" }));

/** Opens a select and picks the option titled `title`. */
async function pick(select: HTMLElement, title: string) {
  fireEvent.mouseDown(select);
  const dropdowns = await waitFor(() => {
    const open = [...document.querySelectorAll<HTMLElement>(".ant-select-dropdown:not(.ant-select-dropdown-hidden)")];
    if (open.length === 0) throw new Error("no open dropdown");
    return open;
  });
  fireEvent.click(await within(dropdowns.at(-1) as HTMLElement).findByTitle(title));
}

test("自动分配 is disabled with the API's reason when actions refuse it", async () => {
  head = {
    album: albumHead(3, {
      actions: {
        ...albumHead(3).actions,
        allocate: { allowed: false, reason_code: "ALBUM_PUBLISHED", reason: "册已发布，先撤回再分配" },
      },
    }),
    etag: '"rev-1"',
  };
  renderApp(EDITOR);
  await map();
  const allocate = screen.getByRole("button", { name: "自动分配" });
  expect(allocate).toHaveProperty("disabled", true);
  fireEvent.mouseEnter(allocate.parentElement as HTMLElement);
  expect(await screen.findByText("册已发布，先撤回再分配")).toBeDefined();
});

test("the allocate dialog names the default allocator and offers only those serving the album's products", async () => {
  renderApp(EDITOR);
  await map();
  fireEvent.click(screen.getByRole("button", { name: "自动分配" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(await dialog.findByText("默认（档位曲线）")).toBeDefined();
  fireEvent.mouseDown(dialog.getByRole("combobox", { name: "算子" }));
  const dropdown = await waitFor(() => {
    const open = document.querySelector<HTMLElement>(".ant-select-dropdown:not(.ant-select-dropdown-hidden)");
    if (open === null) throw new Error("no open dropdown");
    return within(open);
  });
  expect(dropdown.getByTitle("推荐优先")).toBeDefined();
  expect(dropdown.getByTitle("档位曲线")).toBeDefined();
  expect(dropdown.queryByTitle("卡组专用")).toBeNull();
});

test("allocating sends If-Match and an idempotency key, polls the Job every 2 seconds and stops once it is done", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  jobAnswers[PLAN_JOB] = [allocationJob("RUNNING"), allocationJob("SUCCEEDED", PLAN)];
  server.use(
    http.post(action("allocate"), async ({ request }) => {
      await record(request);
      return HttpResponse.json(allocationJob("QUEUED"), { status: 202 });
    }),
  );
  const router = renderApp(EDITOR);
  await map();
  fireEvent.click(screen.getByRole("button", { name: "自动分配" }));
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.click(dialog.getByRole("radio", { name: "全部重排" }));
  await pick(dialog.getByRole("combobox", { name: "算子" }), "推荐优先");
  fireEvent.click(dialog.getByRole("button", { name: "开始分配" }));

  await waitFor(() => expect(router.state.location.search).toEqual({ plan: PLAN_JOB }));
  expect(writes).toEqual([
    {
      url: expect.not.stringContaining("validate_only"),
      ifMatch: '"rev-1"',
      key: expect.stringMatching(/^[0-9a-f-]{36}$/),
      body: { mode: "ALL", allocator: "recommended_first" },
    },
  ]);
  expect((await planPanel()).getByText("正在分配…")).toBeDefined();
  expect(jobReads[PLAN_JOB]).toBe(1);
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(await (await planPanel()).findByText("替换 1 · 新填 1 · 留空 1")).toBeDefined();
  expect(jobReads[PLAN_JOB]).toBe(2);
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(jobReads[PLAN_JOB]).toBe(2);
});

test("「默认」 sends no allocator, and a double submit reuses the dialog's idempotency key", async () => {
  server.use(
    http.post(action("allocate"), async ({ request }) => {
      await record(request);
      return HttpResponse.json(allocationJob("QUEUED"), { status: 202 });
    }),
  );
  jobAnswers[PLAN_JOB] = [allocationJob("RUNNING")];
  renderApp(EDITOR);
  await map();
  fireEvent.click(screen.getByRole("button", { name: "自动分配" }));
  const dialog = within(await screen.findByRole("dialog"));
  const submit = dialog.getByRole("button", { name: "开始分配" });
  fireEvent.click(submit);
  fireEvent.click(submit);
  await waitFor(() => expect(writes.length).toBeGreaterThan(0));
  expect(writes[0]?.body).toEqual({ mode: "EMPTY_ONLY" });
  expect(new Set(writes.map((sent) => sent.key)).size).toBe(1);
});

test("「按条件补齐」 is off by default and sends fill_unmatched once switched on", async () => {
  server.use(
    http.post(action("allocate"), async ({ request }) => {
      await record(request);
      return HttpResponse.json(allocationJob("QUEUED"), { status: 202 });
    }),
  );
  jobAnswers[PLAN_JOB] = [allocationJob("RUNNING")];
  renderApp(EDITOR);
  await map();
  fireEvent.click(screen.getByRole("button", { name: "自动分配" }));
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.click(dialog.getByRole("switch", { name: "按条件补齐" }));
  fireEvent.click(dialog.getByRole("button", { name: "开始分配" }));
  await waitFor(() => expect(writes.length).toBeGreaterThan(0));
  expect(writes[0]?.body).toEqual({ mode: "EMPTY_ONLY", fill_unmatched: true });
});

test("the plan lays ghosts over its cells: replace and fill with the planned item, empty with the API's reason", async () => {
  jobAnswers[PLAN_JOB] = [allocationJob("SUCCEEDED", PLAN)];
  renderApp(`${EDITOR}?plan="${PLAN_JOB}"`);
  const panel = await planPanel();
  expect(await panel.findByText("替换 1 · 新填 1 · 留空 1")).toBeDefined();
  expect(panel.getByText("全部重排")).toBeDefined();
  expect(await panel.findByText("档位曲线")).toBeDefined();

  const first = within(rows().getByRole("listitem", { name: "#1 第 1 关" }));
  expect(await first.findByRole("button", { name: "第 1 格：空（卡）；方案：新填 card-21" })).toBeDefined();
  // Both items null: only the reason shows; nothing is planned in.
  const short = first.getByRole("button", { name: "第 2 格：空（卡）；方案：留空：缺少入门档的卡" });
  expect(short.querySelector('[data-ghost="empty"]')?.textContent).toContain("缺少入门档的卡");
  // A cell the plan does not list keeps its item and shows no ghost.
  expect(first.getByRole("button", { name: "第 3 格：空（卡）" })).toBeDefined();
  const third = within(rows().getByRole("listitem", { name: "#3 第 3 关" }));
  expect(third.getByRole("button", { name: "第 1 格：card-10；方案：替换为 card-20" })).toBeDefined();
  // The planned items are read by id, once.
  expect(idReads).toEqual([[itemId(20), itemId(21)]]);
});

test("the selected cell's entry is spelled out in full in the plan panel; a cell the plan does not list adds nothing", async () => {
  jobAnswers[PLAN_JOB] = [allocationJob("SUCCEEDED", PLAN)];
  renderApp(`${EDITOR}?plan="${PLAN_JOB}"&cell="${cellId(0, 1)}"`);
  const panel = await planPanel();
  expect(await panel.findByText("#1 第 1 关 · 第 2 格：留空：缺少入门档的卡")).toBeDefined();

  const first = within(rows().getByRole("listitem", { name: "#1 第 1 关" }));
  fireEvent.click(await first.findByRole("button", { name: "第 1 格：空（卡）；方案：新填 card-21" }));
  expect(await panel.findByText("#1 第 1 关 · 第 1 格：新填 card-21")).toBeDefined();
  fireEvent.click(first.getByRole("button", { name: "第 3 格：空（卡）" }));
  await waitFor(() => expect(panel.queryByText("选中格")).toBeNull());
});

test("a plan of more than 200 items reads them in batches of at most 200", async () => {
  head = { album: albumHead(90), etag: '"rev-1"' };
  cells = albumCells(head.album);
  const assignments = head.album.slots.flatMap((_, slot) =>
    [0, 1, 2].map((position) => ({
      cell_id: cellId(slot, position),
      from_item_id: null,
      item_id: itemId(1000 + slot * 3 + position),
      empty_reason: null,
    })),
  );
  jobAnswers[PLAN_JOB] = [allocationJob("SUCCEEDED", { ...PLAN, assignments })];
  renderApp(`${EDITOR}?plan="${PLAN_JOB}"`);
  expect(await (await planPanel()).findByText("替换 0 · 新填 270 · 留空 0")).toBeDefined();
  await waitFor(() => expect(idReads.map((ids) => ids.length).sort((a, b) => a - b)).toEqual([70, 200]));
});

test("applying checks with validate_only, then applies with If-Match; done, the preview closes and the cells reread", async () => {
  jobAnswers[PLAN_JOB] = [allocationJob("SUCCEEDED", PLAN)];
  server.use(
    http.post(action("apply-plan"), async ({ request }) => {
      const sent = await record(request);
      if (new URL(sent.url).searchParams.get("validate_only") === "true") return HttpResponse.json({ ok: true });
      head = { album: albumHead(3, { revision: 2 }), etag: '"rev-2"' };
      return HttpResponse.json(head.album);
    }),
  );
  const router = renderApp(`${EDITOR}?plan="${PLAN_JOB}"`);
  const panel = await planPanel();
  await panel.findByText("替换 1 · 新填 1 · 留空 1");
  const before = cellReads;
  fireEvent.click(panel.getByRole("button", { name: "应用方案" }));
  expect(await screen.findByText("已应用方案")).toBeDefined();
  expect(writes).toEqual([
    { url: expect.stringContaining("validate_only=true"), ifMatch: null, key: null, body: { job_id: PLAN_JOB } },
    { url: expect.not.stringContaining("validate_only"), ifMatch: '"rev-1"', key: null, body: { job_id: PLAN_JOB } },
  ]);
  await waitFor(() => expect(router.state.location.search).toEqual({}));
  expect(cellReads).toBeGreaterThan(before);
});

test("a stale plan says the album changed, lists each conflicting cell and applies nothing", async () => {
  jobAnswers[PLAN_JOB] = [allocationJob("SUCCEEDED", PLAN)];
  server.use(
    http.post(action("apply-plan"), async ({ request }) => {
      await record(request);
      return HttpResponse.json(
        {
          type: "about:blank",
          title: "方案已过期",
          status: 409,
          code: "ALLOCATION_PLAN_STALE",
          request_id: "t",
          conflicts: [
            {
              cell_id: cellId(2, 0),
              reason_code: "CELL_ITEM_CHANGED",
              expected_item_id: itemId(10),
              actual_item_id: null,
            },
            { cell_id: cellId(0, 0), reason_code: "ITEM_DELETED", expected_item_id: null, actual_item_id: null },
          ],
        },
        { status: 409, headers: { "Content-Type": "application/problem+json" } },
      );
    }),
  );
  const router = renderApp(`${EDITOR}?plan="${PLAN_JOB}"`);
  const panel = await planPanel();
  await panel.findByText("替换 1 · 新填 1 · 留空 1");
  const before = cellReads;
  fireEvent.click(panel.getByRole("button", { name: "应用方案" }));
  expect(await panel.findByText("册已变化，请重新分配")).toBeDefined();
  const conflicts = within(panel.getByRole("list", { name: "冲突的格" })).getAllByRole("listitem");
  expect(conflicts.map((entry) => entry.textContent)).toEqual([
    "#3 第 3 关 · 第 1 格：格里的件已变化",
    "#1 第 1 关 · 第 1 格：件已删除",
  ]);
  expect(writes).toHaveLength(1);
  expect(writes[0]?.url).toContain("validate_only=true");
  expect(router.state.location.search).toEqual({ plan: PLAN_JOB });
  await waitFor(() => expect(cellReads).toBeGreaterThan(before));
});

test("放弃 only closes the preview; nothing is sent", async () => {
  jobAnswers[PLAN_JOB] = [allocationJob("SUCCEEDED", PLAN)];
  const router = renderApp(`${EDITOR}?plan="${PLAN_JOB}"`);
  const panel = await planPanel();
  await panel.findByText("替换 1 · 新填 1 · 留空 1");
  fireEvent.click(panel.getByRole("button", { name: /放\s?弃/ }));
  await waitFor(() => expect(router.state.location.search).toEqual({}));
  expect(rows().getByRole("button", { name: "第 1 格：空（卡）" })).toBeDefined();
  expect(writes).toEqual([]);
});

test("a failed allocation shows its failure", async () => {
  jobAnswers[PLAN_JOB] = [
    {
      ...allocationJob("FAILED"),
      failure: { code: "ALLOCATION_TOO_LARGE", title: "候选太多，无法分配", hint: null, retryable: false },
    },
  ];
  renderApp(`${EDITOR}?plan="${PLAN_JOB}"`);
  expect(await (await planPanel()).findByText("候选太多，无法分配")).toBeDefined();
});

test("找回最近的方案 reads the album's newest succeeded allocation and previews it", async () => {
  const queries: URLSearchParams[] = [];
  jobAnswers[PLAN_JOB] = [allocationJob("SUCCEEDED", PLAN)];
  server.use(
    http.get("/api/games/card-lab/jobs", ({ request }) => {
      queries.push(new URL(request.url).searchParams);
      return HttpResponse.json(page([allocationJob("SUCCEEDED", PLAN)]));
    }),
  );
  const router = renderApp(EDITOR);
  await map();
  fireEvent.click(screen.getByRole("button", { name: "自动分配" }));
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "找回最近的方案" }));
  await waitFor(() => expect(router.state.location.search).toEqual({ plan: PLAN_JOB }));
  const query = queries[0] as URLSearchParams;
  expect(query.get("target_kind")).toBe("ALBUM");
  expect(query.get("target_id")).toBe(ALBUM_ID);
  expect(query.get("target_action")).toBe("allocate");
  expect(query.getAll("state")).toEqual(["SUCCEEDED"]);
  expect(query.getAll("sort")).toEqual(["-created_at"]);
  expect(query.get("page_size")).toBe("1");
  expect(await (await planPanel()).findByText("替换 1 · 新填 1 · 留空 1")).toBeDefined();
});

test("找回 without any plan says so", async () => {
  server.use(http.get("/api/games/card-lab/jobs", () => HttpResponse.json(page([]))));
  renderApp(EDITOR);
  await map();
  fireEvent.click(screen.getByRole("button", { name: "自动分配" }));
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "找回最近的方案" }));
  expect(await screen.findByText("这本册还没有成功的分配方案")).toBeDefined();
});

// ── 导出 ────────────────────────────────────────────────────────────────────────────────────────────────────────

const exportJob = (state: Job["state"], extra: Partial<Job> = {}): Job =>
  job(71, {
    type: "albums.export",
    state,
    target: { kind: "ALBUM", id: ALBUM_ID, action: "export" },
    params: { album_id: ALBUM_ID, format: "zip" },
    finished_at: state === "RUNNING" ? null : "2026-11-29T02:40:01.300Z",
    ...extra,
  });

const FILES = {
  files: [
    { name: "新手册.zip", media_type: "application/zip", size_bytes: 2048, expires_at: "2999-01-01T00:00:00.000Z" },
  ],
};

test("导出 follows the cells' actions.export", async () => {
  cells = albumCells(head.album, MIXED_FILL);
  renderApp(EDITOR);
  await map();
  const button = screen.getByRole("button", { name: /导\s?出/ });
  expect(button).toHaveProperty("disabled", true);
  fireEvent.mouseEnter(button.parentElement as HTMLElement);
  expect(await screen.findByText("册还没有发布")).toBeDefined();
});

test("exporting sends the format with an idempotency key, polls, and lists the files as plain J12 download links", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  jobAnswers[EXPORT_JOB] = [exportJob("RUNNING"), exportJob("SUCCEEDED", { result: FILES })];
  server.use(
    http.post(action("export"), async ({ request }) => {
      await record(request);
      return HttpResponse.json(exportJob("QUEUED"), { status: 202 });
    }),
  );

  const router = renderApp(EDITOR);
  await map();
  fireEvent.click(screen.getByRole("button", { name: /导\s?出/ }));
  const dialog = within(await screen.findByRole("dialog"));
  await dialog.findByText("通用 ZIP");
  fireEvent.click(dialog.getByRole("button", { name: "开始导出" }));
  await waitFor(() => expect(router.state.location.search).toEqual({ export: EXPORT_JOB }));
  expect(writes).toEqual([
    { url: expect.any(String), ifMatch: null, key: expect.stringMatching(/^[0-9a-f-]{36}$/), body: { format: "zip" } },
  ]);
  expect((await exportPanel()).getByText("正在导出…")).toBeDefined();
  await act(() => vi.advanceTimersByTimeAsync(2000));
  // A plain link: the browser streams the file to disk (an export may be 512 MB), nothing is read into memory.
  const file = await (await exportPanel()).findByRole("link", { name: /新手册\.zip/ });
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(jobReads[EXPORT_JOB]).toBe(2);
  expect(file.getAttribute("href")).toBe(
    `/api/games/card-lab/jobs/${EXPORT_JOB}/files/${encodeURIComponent("新手册.zip")}`,
  );
  expect(file.getAttribute("download")).toBe("新手册.zip");
});

test("a file past its expires_at is offered as expired, without a link or a request", async () => {
  const expired = { files: [{ ...FILES.files[0], expires_at: "2000-01-01T00:00:00.000Z" }] };
  jobAnswers[EXPORT_JOB] = [exportJob("SUCCEEDED", { result: expired })];
  renderApp(`${EDITOR}?export="${EXPORT_JOB}"`);
  const panel = await exportPanel();
  expect(await panel.findByText("文件已过期，请重新导出")).toBeDefined();
  expect(panel.queryByRole("link", { name: /新手册\.zip/ })).toBeNull();
  expect((panel.getByRole("button", { name: /新手册\.zip/ }) as HTMLButtonElement).disabled).toBe(true);
});

test("a refused export lists every problem; one with a cell selects it and scrolls it into view", async () => {
  head = { album: albumHead(60), etag: '"rev-1"' };
  cells = albumCells(head.album, MIXED_FILL, { export: { allowed: true } });
  jobAnswers[EXPORT_JOB] = [
    exportJob("FAILED", {
      failure: {
        code: "ALBUM_EXPORT_REJECTED",
        title: "导出器拒绝了这本册",
        hint: null,
        retryable: false,
        problems: [
          { cell_id: cellId(40, 1), code: "CARD_TOO_WEAK", message: "这张卡太弱" },
          { slot_index: 2, code: "SLOT_THIN", message: "这一关卡太少" },
          { code: "NO_BOSS", message: "整册缺少 Boss 关" },
        ],
      },
    }),
  ];
  const router = renderApp(`${EDITOR}?export="${EXPORT_JOB}"`);
  const panel = await exportPanel();
  expect(await panel.findByText("导出器拒绝了这本册")).toBeDefined();
  const problems = within(panel.getByRole("list", { name: "导出问题" })).getAllByRole("listitem");
  expect(problems.map((entry) => entry.textContent)).toEqual([
    "#41 第 41 关 · 第 2 格：这张卡太弱",
    "#3 第 3 关：这一关卡太少",
    "整册缺少 Boss 关",
  ]);
  fireEvent.click(within(problems[0] as HTMLElement).getByText("#41 第 41 关 · 第 2 格"));
  await waitFor(() => expect(router.state.location.search).toEqual({ export: EXPORT_JOB, cell: cellId(40, 1) }));
  expect(scrolls.at(-1)).toBe(40 * ROW_HEIGHT);
  // jsdom lays nothing out: put the body back at the top so the next jump is measured from there.
  (document.querySelector("[data-page-body]") as HTMLElement).scrollTo({ top: 0 });
  fireEvent.click(within(problems[1] as HTMLElement).getByText("#3 第 3 关"));
  await waitFor(() => expect(router.state.location.search).toEqual({ export: EXPORT_JOB, cell: cellId(2, 0) }));
  expect(scrolls.at(-1)).toBe(2 * ROW_HEIGHT);
});

test("ALBUM_CHANGED asks for a new export", async () => {
  jobAnswers[EXPORT_JOB] = [
    exportJob("FAILED", {
      failure: { code: "ALBUM_CHANGED", title: "册已变化", hint: null, retryable: false },
    }),
  ];
  renderApp(`${EDITOR}?export="${EXPORT_JOB}"`);
  expect(await (await exportPanel()).findByText("册在导出期间被修改，请重新导出")).toBeDefined();
});

test("release publishing keeps the reviewed digest after a background refresh and never submits the new content", async () => {
  head.album = albumHead(1, { release_formats: ["card.levels"] });
  cells = { ...albumCells(head.album, () => 1, { publish: { allowed: true } }), review_digest: "review-original" };
  cells.review_album.notes = [{ cell_id: cellId(0, 0), message: "未完成精测" }];
  server.use(
    http.post(action("publish"), async ({ request }) => {
      await record(request);
      return problem(412, "ALBUM_CHANGED", "审核内容已变化");
    }),
  );
  const router = renderApp(EDITOR);
  await map();
  fireEvent.click(screen.getByRole("button", { name: /发\s?布$/ }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText("发布前审核")).toBeDefined();
  expect(dialog.getByText("未完成精测 · 1 个位置")).toBeDefined();
  expect(dialog.getByRole("button", { name: "确认并生成发布包" })).toHaveProperty("disabled", false);
  cells = { ...cells, review_digest: "review-new", review_album: { ...cells.review_album, notes: [] } };
  await act(async () => {
    router.options.context.queryClient.setQueryData(["card-lab", "album-cells", ALBUM_ID], cells);
  });
  expect(dialog.getByText("未完成精测 · 1 个位置")).toBeDefined();
  fireEvent.click(dialog.getByRole("button", { name: "确认并生成发布包" }));
  await screen.findByText("册已被修改，已刷新");
  expect(writes).toHaveLength(1);
  expect(writes[0]?.ifMatch).toBe('"review-original"');
  expect(writes[0]?.key).toMatch(/^[0-9a-f-]{36}$/);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.queryByText("发布成功")).toBeNull();
});

test("release admission shows a persistent job and completion refreshes the album", async () => {
  const publishId = jobId(72);
  head.album = albumHead(1, { release_formats: ["card.levels"] });
  cells = albumCells(head.album, () => 1, { publish: { allowed: true } });
  const pending = job(72, {
    type: "albums.publish",
    state: "RUNNING",
    target: { kind: "ALBUM", id: ALBUM_ID, action: "publish" },
    finished_at: null,
  });
  jobAnswers[publishId] = [pending];
  server.use(
    http.post(action("publish"), async ({ request }) => {
      await record(request);
      return HttpResponse.json(pending, { status: 202 });
    }),
  );
  const router = renderApp(EDITOR);
  await map();
  fireEvent.click(screen.getByRole("button", { name: /发\s?布$/ }));
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "确认并生成发布包" }));
  expect(await screen.findByText("正在生成发布包…")).toBeDefined();
  expect(screen.queryByText("发布成功")).toBeNull();
  await waitFor(() => expect(router.state.location.search).toEqual({ publish: publishId }));
  head.album = albumHead(1, {
    release_formats: ["card.levels"],
    archives: [{ format: "card.levels", sha256: "a".repeat(64), size: 100 }],
    state: "PUBLISHED",
  });
  const reads = cellReads;
  await act(async () => {
    router.options.context.queryClient.setQueryData(["card-lab", "job", publishId], { ...pending, state: "SUCCEEDED" });
  });
  expect(await screen.findByText("发布成功")).toBeDefined();
  await waitFor(() => expect(cellReads).toBeGreaterThan(reads));
  expect(screen.getByRole("link", { name: "查看任务详情" }).getAttribute("href")).toBe(
    `/games/card-lab/jobs/${publishId}`,
  );
});

test("released exports offer only archived formats and no recoding controls", async () => {
  head.album = albumHead(1, {
    release_formats: ["card.levels"],
    archives: [{ format: "card.levels", sha256: "b".repeat(64), size: 256 }],
    state: "PUBLISHED",
  });
  cells = albumCells(head.album, () => 1, { export: { allowed: true } });
  renderApp(EDITOR);
  await map();
  fireEvent.click(screen.getByRole("button", { name: /导\s?出$/ }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText("下载发布时固定的归档包")).toBeDefined();
  expect(dialog.queryByRole("switch", { name: "压缩指定图片册位" })).toBeNull();
  fireEvent.mouseDown(dialog.getByRole("combobox", { name: "格式" }));
  const dropdown = await waitFor(() => {
    const element = document.querySelector<HTMLElement>(".ant-select-dropdown:not(.ant-select-dropdown-hidden)");
    if (element === null) throw new Error("No export format dropdown");
    return within(element);
  });
  expect(dropdown.getByTitle("关卡包")).toBeDefined();
  expect(dropdown.queryByTitle("通用 ZIP")).toBeNull();
});

test("frozen releases expose a copy action and explain why a fresh release is needed", async () => {
  head.album = albumHead(1, { release_formats: ["card.levels"], state: "PUBLISHED" });
  cells = albumCells(head.album, () => 1);
  renderApp(EDITOR);
  expect(await screen.findByText("此册为已冻结的旧发布")).toBeDefined();
  expect(screen.getByRole("button", { name: "复制为草稿" })).toHaveProperty("disabled", false);
});

test("a failed release remains actionable as a draft and shows the job failure", async () => {
  const publishId = jobId(73);
  head.album = albumHead(1, { release_formats: ["card.levels"] });
  cells = albumCells(head.album, () => 1, { publish: { allowed: true } });
  jobAnswers[publishId] = [
    job(73, {
      type: "albums.publish",
      state: "FAILED",
      target: { kind: "ALBUM", id: ALBUM_ID, action: "publish" },
      failure: { code: "ALBUM_CHANGED", title: "发布前内容已变化", hint: "请重新审核草稿", retryable: false },
    }),
  ];
  renderApp(`${EDITOR}?publish=${publishId}`);
  const panel = within(await screen.findByRole("region", { name: "发布任务" }));
  expect(await panel.findByText("发布前内容已变化")).toBeDefined();
  expect(panel.getByText("请重新审核草稿")).toBeDefined();
  expect(screen.getByRole("button", { name: /发\s?布$/ })).toHaveProperty("disabled", false);
  expect(screen.queryByText("发布成功")).toBeNull();
});

test.each(["HEAD_FIRST", "CELLS_FIRST"])(
  "release review uses the A11 names and digest when requests interleave (%s)",
  async (order) => {
    const original = albumHead(1, { name: "旧册名", release_formats: ["card.levels"] });
    const changed = {
      ...original,
      name: "新册名",
      slots: original.slots.map((slot) => ({ ...slot, name: "新册位名" })),
    };
    head.album = order === "HEAD_FIRST" ? changed : original;
    const reviewed = order === "HEAD_FIRST" ? original : changed;
    cells = { ...albumCells(reviewed, () => 1, { publish: { allowed: true } }), review_digest: `review-${order}` };
    server.use(
      http.post(action("publish"), async ({ request }) => {
        await record(request);
        return problem(412, "ALBUM_CHANGED", "审核内容已变化");
      }),
    );
    const router = renderApp(EDITOR);
    await map();
    fireEvent.click(screen.getByRole("button", { name: /发\s?布$/ }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText(`审核「${reviewed.name}」的 3 个位置`)).toBeDefined();
    expect(dialog.getAllByText(reviewed.slots[0]?.name ?? "")).toHaveLength(3);
    const reviewedDigest = cells.review_digest;
    await act(async () => {
      router.options.context.queryClient.setQueryData(["card-lab", "album", ALBUM_ID], {
        album: changed,
        etag: '"changed"',
      });
      router.options.context.queryClient.setQueryData(["card-lab", "album-cells", ALBUM_ID], {
        ...albumCells(changed, () => 1, { publish: { allowed: true } }),
        review_digest: "background",
      });
    });
    expect(dialog.getByText(`审核「${reviewed.name}」的 3 个位置`)).toBeDefined();
    fireEvent.click(dialog.getByRole("button", { name: "确认并生成发布包" }));
    await screen.findByText("册已被修改，已刷新");
    expect(writes).toHaveLength(1);
    expect(writes[0]?.ifMatch).toBe(`"${reviewedDigest}"`);
  },
);

test("generic albums do not offer exporters declared for release delivery", async () => {
  server.use(
    http.get("/api/games/card-lab/exporters", () =>
      HttpResponse.json({
        ...EXPORTERS,
        items: EXPORTERS.items.map((entry) =>
          entry.format === "card.levels" ? { ...entry, release_formats: ["card.levels"] } : entry,
        ),
      }),
    ),
  );
  renderApp(EDITOR);
  await map();
  fireEvent.click(screen.getByRole("button", { name: /导\s?出$/ }));
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.mouseDown(dialog.getByRole("combobox", { name: "格式" }));
  const dropdown = await waitFor(() => {
    const element = document.querySelector<HTMLElement>(".ant-select-dropdown:not(.ant-select-dropdown-hidden)");
    if (element === null) throw new Error("No export format dropdown");
    return within(element);
  });
  expect(dropdown.getByTitle("通用 ZIP")).toBeDefined();
  expect(dropdown.queryByTitle("关卡包")).toBeNull();
});

test("a released asset contract displays one accurate archive notice", async () => {
  head.album = albumHead(1, {
    exporter: "asset-pack",
    manifest: { pack: "fixture", digest: "a".repeat(64), contract_digest: "b".repeat(64) },
    release_formats: ["asset-pack"],
    archives: [{ format: "asset-pack", sha256: "c".repeat(64), size: 512 }],
    state: "PUBLISHED",
  });
  cells = albumCells(head.album, () => 1, { export: { allowed: true } });
  renderApp(EDITOR);
  await map();
  fireEvent.click(screen.getByRole("button", { name: /导\s?出$/ }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getAllByRole("alert")).toHaveLength(1);
  expect(dialog.getByText("下载按游戏合同固定的素材包")).toBeDefined();
  expect(dialog.getByText("登记素材与图片编码已在发布时按合同固定，重复下载返回同一份文件。")).toBeDefined();
  expect(dialog.queryByText(/储备槽/)).toBeNull();
});
