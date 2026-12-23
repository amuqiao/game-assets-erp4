// Where albums show outside the editor (M3 F3): an item's 所在册位, the home page's unfilled-draft count and recent albums, the game
// integration page's allocator and exporter counts, and the Job detail of an album action (allocate, export).
import type { components } from "@erp4/api-types";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { beforeEach, expect, test } from "vitest";
import { rememberAlbum } from "../src/app/recent-albums.ts";
import { ALBUM_ID, albumCells, albumHead, albumRow, cellId } from "./album-fixtures.ts";
import { page } from "./fixtures.ts";
import { CARD_ITEM, CARD_LADDER, CARD_LINEAGE, CARD_ROWS, itemId } from "./item-fixtures.ts";
import { CARD_LAB_JOB_TYPES, job } from "./job-fixtures.ts";
import { problem, server } from "./msw.ts";
import { renderApp } from "./render.tsx";

type Schemas = components["schemas"];
type Job = Schemas["Job"];

const OTHER_ID = "01b00000-0000-7000-8000-000000000002";

beforeEach(() => {
  server.use(
    http.get("/api/game-retirements", () => HttpResponse.json(page([]))),
    http.get(`/api/games/card-lab/albums/${ALBUM_ID}`, () =>
      HttpResponse.json(albumHead(3), { headers: { ETag: '"r"' } }),
    ),
    http.get(`/api/games/card-lab/albums/${ALBUM_ID}/cells`, () => HttpResponse.json(albumCells(albumHead(3)))),
    http.get("/api/games/card-lab/items/:id/content", () => new HttpResponse("fire-21-1")),
    http.get("/api/games/card-lab/job-types", () => HttpResponse.json(CARD_LAB_JOB_TYPES)),
    http.get("/api/games/card-lab/presets", () => HttpResponse.json(page([]))),
    http.get("/api/games/card-lab/jobs", () => HttpResponse.json(page([]))),
    http.get("/api/games/card-lab/jobs/:id/attempts", () => HttpResponse.json(page([]))),
    http.post("/api/games/card-lab/items:search", () => HttpResponse.json({ ...page(CARD_ROWS), page_size: 12 })),
    http.get("/api/games/card-lab/grade-ladders/:productId", () => HttpResponse.json(CARD_LADDER)),
    http.get("/api/games/card-lab/items/:id", () => HttpResponse.json(CARD_ITEM)),
    http.get("/api/games/card-lab/items/:id/lineage", () => HttpResponse.json(CARD_LINEAGE)),
  );
});

// ── 所在册位 ────────────────────────────────────────────────────────────────────────────────────────────────────

test("an item's 所在册位 lists each album and slot; a link opens the editor with its cell selected", async () => {
  const queries: URLSearchParams[] = [];
  const slotOf = (id: string, title: string, brief: string) => ({
    ...(albumHead(1).slots[0] as Schemas["Slot"]),
    id,
    title,
    brief,
  });
  server.use(
    http.get(`/api/games/card-lab/albums/${ALBUM_ID}`, () =>
      HttpResponse.json({ ...albumHead(1), slots: [slotOf("s", "第三关", "教学关")] }, { headers: { ETag: '"r"' } }),
    ),
    http.get(`/api/games/card-lab/albums/${OTHER_ID}`, () =>
      HttpResponse.json(
        { ...albumHead(1), id: OTHER_ID, slots: [slotOf("t", "首页底图", "主页背景")] },
        { headers: { ETag: '"r"' } },
      ),
    ),
    http.get("/api/games/card-lab/album-placements", ({ request }) => {
      queries.push(new URL(request.url).searchParams);
      return HttpResponse.json(
        page([
          {
            album: { kind: "ALBUM", id: ALBUM_ID, name: "新手册" },
            album_state: "DRAFT",
            slot_id: "s",
            slot_index: 2,
            cell_id: cellId(2, 1),
            item_id: CARD_ITEM.id,
          },
          {
            album: { kind: "ALBUM", id: OTHER_ID, name: "进阶册" },
            album_state: "PUBLISHED",
            slot_id: "t",
            slot_index: 0,
            cell_id: cellId(0, 0),
            item_id: CARD_ITEM.id,
          },
        ]),
      );
    }),
  );
  const router = renderApp(`/games/card-lab/items/${CARD_ITEM.id}`);
  const list = within(await screen.findByRole("list", { name: "所在册位" }));
  expect(queries[0]?.get("item_id")).toBe(CARD_ITEM.id);
  // The slot's title and brief come from the album head.
  expect(await list.findByText("教学关")).toBeDefined();
  expect(await list.findByText("主页背景")).toBeDefined();
  const entries = list.getAllByRole("listitem").map((entry) => entry.textContent);
  expect(entries).toEqual(["新手册 · 第 3 册位草稿第三关教学关", "进阶册 · 第 1 册位已发布首页底图主页背景"]);
  fireEvent.click(list.getByRole("link", { name: "新手册 · 第 3 册位" }));
  await waitFor(() => expect(router.state.location.pathname).toBe(`/games/card-lab/albums/${ALBUM_ID}`));
  expect(router.state.location.search).toEqual({ cell: cellId(2, 1) });
});

test("an item in no album says so", async () => {
  renderApp(`/games/card-lab/items/${CARD_ITEM.id}`);
  expect(await screen.findByText("不在任何册里")).toBeDefined();
});

// ── 首页 ────────────────────────────────────────────────────────────────────────────────────────────────────────

const block = (name: string) => within(screen.getByRole("generic", { name }));

test("首页 counts the unfilled drafts in 待处理 (A1 by state and fill) and lists the albums this browser opened last", async () => {
  const queries: URLSearchParams[] = [];
  server.use(
    http.get("/api/games/card-lab/albums", ({ request }) => {
      queries.push(new URL(request.url).searchParams);
      return HttpResponse.json(page([albumRow()]));
    }),
  );
  rememberAlbum("card-lab", { id: OTHER_ID, name: "进阶册" });
  rememberAlbum("card-lab", { id: ALBUM_ID, name: "新手册" });
  rememberAlbum("card-lab", { id: OTHER_ID, name: "进阶册（改名）" });
  renderApp("/games/card-lab");
  const drafts = await screen.findByRole("link", { name: "未填满的草稿册" });
  expect(drafts.getAttribute("href")).toContain("/games/card-lab/albums");
  expect(drafts.getAttribute("href")).toContain("filled=false");
  const query = queries[0] as URLSearchParams;
  expect(query.getAll("state")).toEqual(["DRAFT"]);
  expect(query.get("filled")).toBe("false");

  const recent = block("继续上次的册").getAllByRole("link");
  expect(recent.map((link) => link.textContent)).toEqual(["进阶册（改名）", "新手册"]);
  expect(recent[0]?.getAttribute("href")).toBe(`/games/card-lab/albums/${OTHER_ID}`);
});

test("继续上次的册 folds to one line when this browser opened none", async () => {
  renderApp("/games/card-lab");
  expect(await screen.findByText("这台电脑还没有打开过册")).toBeDefined();
});

test("opening an album in the editor records it for 继续上次的册", async () => {
  server.use(
    http.get(`/api/games/card-lab/albums/${ALBUM_ID}`, () =>
      HttpResponse.json(
        {
          id: ALBUM_ID,
          name: "新手册",
          exporter: "zip",
          manifest: null,
          release_formats: [],
          archives: [],
          state: "DRAFT",
          revision: 1,
          slots: [],
          published_at: null,
          created_at: "2026-11-29T03:00:00.000Z",
          deleted_at: null,
          actions: {
            edit: { allowed: true },
            withdraw: { allowed: false },
            allocate: { allowed: false },
            copy: { allowed: true },
            delete: { allowed: true },
          },
        } satisfies Schemas["Album"],
        { headers: { ETag: '"rev-1"' } },
      ),
    ),
    http.get(`/api/games/card-lab/albums/${ALBUM_ID}/cells`, () =>
      HttpResponse.json({
        cells: [],
        actions: { publish: { allowed: false }, export: { allowed: false } },
        problems: [],
        review_digest: "review-fixture",
        review_album: { name: "新手册", notes: [], slots: [] },
      } satisfies Schemas["AlbumCells"]),
    ),
  );
  renderApp(`/games/card-lab/albums/${ALBUM_ID}`);
  await screen.findByRole("navigation", { name: "册位地图" });
  await waitFor(() =>
    expect(JSON.parse(localStorage.getItem("erp4:recent-albums:card-lab") ?? "[]")).toEqual([
      { id: ALBUM_ID, name: "新手册" },
    ]),
  );
});

// ── 游戏接入 ────────────────────────────────────────────────────────────────────────────────────────────────────

test("游戏接入 counts the allocators and exporters in its header", async () => {
  renderApp("/games/example/integration");
  expect(await screen.findByText(/^· 分配算子 3 · 导出器 2$/)).toBeDefined();
});

test("a failed registry read says why in the header", async () => {
  server.use(http.get("/api/games/:gameId/exporters", () => problem(500, "INTERNAL_ERROR", "服务内部错误")));
  renderApp("/games/example/integration");
  expect(await screen.findByText(/导出器 读取失败（服务内部错误）/)).toBeDefined();
});

// ── Job 详情 ────────────────────────────────────────────────────────────────────────────────────────────────────

const NOT_SUBMITTABLE = { allowed: false, reason_code: "JOB_TYPE_NOT_SUBMITTABLE", reason: "这个类型不能直接提交" };

const albumJob = (n: number, action: "allocate" | "export", extra: Partial<Job> = {}): Job => {
  const base = job(n, {
    type: `albums.${action}`,
    target: { kind: "ALBUM", id: ALBUM_ID, action },
    params: { album_id: ALBUM_ID },
    ...extra,
  });
  return { ...base, actions: { ...base.actions, rerun: NOT_SUBMITTABLE } };
};

const showJob = (target: Job) => {
  server.use(http.get(`/api/games/card-lab/jobs/${target.id}`, () => HttpResponse.json(target)));
  return renderApp(`/games/card-lab/jobs/${target.id}`);
};

test("an allocation Job sums its plan up and links to the preview; 以此参数再生产 is not offered", async () => {
  const target = albumJob(80, "allocate", {
    result: {
      album_revision: 3,
      mode: "EMPTY_ONLY",
      allocator: "card.curve",
      assignments: [
        { cell_id: cellId(0, 0), from_item_id: null, item_id: itemId(1), empty_reason: null },
        { cell_id: cellId(0, 1), from_item_id: itemId(2), item_id: itemId(3), empty_reason: null },
        { cell_id: cellId(0, 2), from_item_id: null, item_id: null, empty_reason: { code: "X", message: "缺货" } },
        { cell_id: cellId(1, 0), from_item_id: null, item_id: itemId(4), empty_reason: null },
      ],
    },
  });
  const router = showJob(target);
  const result = within(await screen.findByRole("region", { name: "结果" }));
  expect(result.getByText("只填空格")).toBeDefined();
  expect(await result.findByText("档位曲线")).toBeDefined();
  expect(result.getByText("替换 1 · 新填 2 · 留空 1")).toBeDefined();
  expect(screen.queryByRole("button", { name: "以此参数再生产" })).toBeNull();
  fireEvent.click(result.getByRole("link", { name: "在册编辑里预览方案" }));
  await waitFor(() => expect(router.state.location.pathname).toBe(`/games/card-lab/albums/${ALBUM_ID}`));
  expect(router.state.location.search).toEqual({ plan: target.id });
});

test("an export Job lists its files as plain J12 links; an expired one is marked, not linked", async () => {
  const job = albumJob(81, "export", {
    result: {
      files: [
        { name: "levels.zip", media_type: "application/zip", size_bytes: 10, expires_at: "2999-01-01T00:00:00Z" },
        { name: "old.zip", media_type: "application/zip", size_bytes: 10, expires_at: "2000-01-01T00:00:00Z" },
      ],
    },
  });
  showJob(job);
  const files = within(await screen.findByRole("list", { name: "导出的文件" }));
  const link = files.getByRole("link", { name: /levels\.zip/ });
  expect(link.getAttribute("href")).toBe(`/api/games/card-lab/jobs/${job.id}/files/levels.zip`);
  expect(link.getAttribute("download")).toBe("levels.zip");
  expect(files.queryByRole("link", { name: /old\.zip/ })).toBeNull();
  expect(files.getByText("文件已过期，请重新导出")).toBeDefined();
});

test("a refused export shows its problems, each with a link to its cell", async () => {
  const router = showJob(
    albumJob(82, "export", {
      state: "FAILED",
      failure: {
        code: "ALBUM_EXPORT_REJECTED",
        title: "导出器拒绝了这本册",
        hint: null,
        retryable: false,
        problems: [
          { slot_index: 4, cell_id: cellId(4, 0), code: "WEAK", message: "这张卡太弱" },
          { code: "NO_BOSS", message: "整册缺少 Boss 关" },
        ],
      },
    }),
  );
  expect(await screen.findByText("导出器拒绝了这本册")).toBeDefined();
  const problems = within(screen.getByRole("list", { name: "导出问题" })).getAllByRole("listitem");
  expect(problems.map((entry) => entry.textContent)).toEqual(["#5 册位：这张卡太弱", "整册缺少 Boss 关"]);
  fireEvent.click(within(problems[0] as HTMLElement).getByRole("link", { name: "#5 册位" }));
  await waitFor(() => expect(router.state.location.pathname).toBe(`/games/card-lab/albums/${ALBUM_ID}`));
  expect(router.state.location.search).toEqual({ cell: cellId(4, 0) });
});
