import type { components } from "@erp4/api-types";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { beforeEach, expect, test } from "vitest";
import { ALBUM_ID, albumCells, albumHead, albumRow } from "./album-fixtures.ts";
import { page } from "./fixtures.ts";
import { problem, server } from "./msw.ts";
import { renderApp } from "./render.tsx";

type Schemas = components["schemas"];

const LIST = "/api/games/card-lab/albums";
const OTHER_ID = "01b00000-0000-7000-8000-000000000002";
const NEW_ID = "01b00000-0000-7000-8000-000000000003";
const custom = (albumId: string, name: string) => new RegExp(`/api/games/card-lab/albums/${albumId}:${name}$`);

let rows: Schemas["AlbumRow"][];
const listQueries: URLSearchParams[] = [];
const sent: { method: string; url: string; ifMatch: string | null; body: unknown }[] = [];

const record = async (request: Request) => {
  const text = await request.text();
  sent.push({
    method: request.method,
    url: request.url,
    ifMatch: request.headers.get("If-Match"),
    body: text ? JSON.parse(text) : null,
  });
};

beforeEach(() => {
  rows = [
    albumRow(),
    albumRow({
      id: OTHER_ID,
      name: "进阶册",
      state: "PUBLISHED",
      slot_count: 2,
      fill: { cell_count: 6, filled_count: 6 },
      actions: {
        copy: { allowed: true },
        delete: { allowed: false, reason_code: "ALBUM_DELETED", reason: "册已删除" },
      },
    }),
  ];
  listQueries.length = 0;
  sent.length = 0;
  server.use(
    ...[ALBUM_ID, OTHER_ID, NEW_ID].flatMap((id) => {
      const album = albumHead(3, { id });
      return [
        http.get(`${LIST}/${id}`, () => HttpResponse.json(album, { headers: { ETag: '"r"' } })),
        http.get(`${LIST}/${id}/cells`, () => HttpResponse.json(albumCells(album))),
      ];
    }),
    http.get(LIST, ({ request }) => {
      listQueries.push(new URL(request.url).searchParams);
      return HttpResponse.json(page(rows));
    }),
  );
});

const table = async () => within(await screen.findByRole("table"));

test("the list shows each album's state, fill, slots and update time; a row opens the editor", async () => {
  const router = renderApp("/games/card-lab/albums");
  const list = await table();
  const row = (await list.findByText("新手册")).closest("tr") as HTMLElement;
  expect(within(row).getByText("草稿")).toBeDefined();
  expect(within(row).getByLabelText("填充 4 / 9")).toBeDefined();
  expect(within(row).getByText("3")).toBeDefined();
  expect(listQueries[0]?.getAll("sort")).toEqual(["-updated_at"]);

  fireEvent.click(row);
  await waitFor(() => expect(router.state.location.pathname).toBe(`/games/card-lab/albums/${ALBUM_ID}`));
});

test("the filters, sort and search go to A1 and show as chips", async () => {
  renderApp('/games/card-lab/albums?state=["DRAFT"]&filled=false&q="新手"&sort="name"');
  await table();
  const query = listQueries.at(-1) as URLSearchParams;
  expect(query.getAll("state")).toEqual(["DRAFT"]);
  expect(query.get("filled")).toBe("false");
  expect(query.get("q")).toBe("新手");
  expect(query.getAll("sort")).toEqual(["name"]);
  expect(screen.getByText("状态：草稿")).toBeDefined();
  expect(screen.getAllByText("未填满").some((element) => element.closest(".ant-tag") !== null)).toBe(true);
});

test("the card view shows a card per album with its state and fill; a card opens the editor", async () => {
  const router = renderApp('/games/card-lab/albums?view="card"');
  const cards = within(await screen.findByRole("region", { name: "卡片视图" }));
  expect(cards.getByText("6 / 6")).toBeDefined();
  fireEvent.click(cards.getByText("进阶册"));
  await waitFor(() => expect(router.state.location.pathname).toBe(`/games/card-lab/albums/${OTHER_ID}`));
});

test("新建 builds N slots from the product × count template, then opens the new album", async () => {
  server.use(
    http.get("/api/games/:gameId/exporters", () =>
      HttpResponse.json({
        items: [{ album_kind: "GENERAL", format: "zip", title: "通用 ZIP", description: "d", origin: "PLATFORM" }],
        page: 1,
        page_size: 100,
        total: 1,
      }),
    ),
    http.post(LIST, async ({ request }) => {
      await record(request);
      return HttpResponse.json({ ...albumHead(2), id: NEW_ID, name: "第三册" }, { status: 201 });
    }),
  );
  const router = renderApp("/games/card-lab/albums");
  await table();
  fireEvent.click(screen.getByRole("button", { name: "新建册" }));
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.change(dialog.getByRole("textbox"), { target: { value: " 第三册 " } });
  fireEvent.mouseDown(dialog.getByRole("combobox", { name: "册用途" }));
  fireEvent.click(await screen.findByText("通用册", { selector: ".ant-select-item-option-content" }));
  await dialog.findByRole("spinbutton", { name: "册位数" });
  fireEvent.change(dialog.getByRole("spinbutton", { name: "数量" }), { target: { value: "2" } });
  fireEvent.click(dialog.getByRole("button", { name: "添加产品" }));
  const counts = dialog.getAllByRole("spinbutton", { name: "数量" });
  fireEvent.change(counts[1] as HTMLElement, { target: { value: "1" } });
  fireEvent.change(dialog.getByRole("spinbutton", { name: "册位数" }), { target: { value: "3" } });
  fireEvent.click(dialog.getByRole("button", { name: /新\s?建/ }));

  await waitFor(() => expect(router.state.location.pathname).toBe(`/games/card-lab/albums/${NEW_ID}`));
  const requirements = [
    { product_id: "card", count: 2 },
    { product_id: "card", count: 1 },
  ];
  expect(sent).toEqual([
    {
      method: "POST",
      url: expect.stringMatching(/\/albums$/),
      ifMatch: null,
      body: {
        name: "第三册",
        exporter: "zip",
        slots: [1, 2, 3].map((n) => ({ name: `册位 ${n}`, requirements })),
      },
    },
  ]);
});

test("a refused creation shows the problem with its field messages", async () => {
  server.use(
    http.post(LIST, () =>
      HttpResponse.json(
        {
          type: "about:blank",
          title: "请求不符合要求",
          status: 422,
          code: "VALIDATION_FAILED",
          request_id: "t",
          errors: [{ pointer: "/slots/0/requirements/1", code: "DUPLICATE", message: "同一册位内产品不能重复" }],
        },
        { status: 422, headers: { "Content-Type": "application/problem+json" } },
      ),
    ),
  );
  renderApp("/games/card-lab/albums");
  await table();
  fireEvent.click(screen.getByRole("button", { name: "新建册" }));
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.change(dialog.getByRole("textbox"), { target: { value: "x" } });
  fireEvent.mouseDown(dialog.getByRole("combobox", { name: "册用途" }));
  fireEvent.click(await screen.findByText("通用册", { selector: ".ant-select-item-option-content" }));
  await dialog.findByRole("spinbutton", { name: "册位数" });
  fireEvent.click(dialog.getByRole("button", { name: /新\s?建/ }));
  expect(await dialog.findByText("请求不符合要求")).toBeDefined();
  expect(dialog.getByText("同一册位内产品不能重复")).toBeDefined();
});

test("复制 and 删除 follow each row's actions: a refused one is disabled with the API's reason", async () => {
  renderApp("/games/card-lab/albums");
  const list = await table();
  const second = (await list.findByText("进阶册")).closest("tr") as HTMLElement;
  const remove = within(second).getByRole("button", { name: /删\s?除/ });
  expect(remove).toHaveProperty("disabled", true);
  fireEvent.mouseEnter(remove.parentElement as HTMLElement);
  expect(await screen.findByText("册已删除")).toBeDefined();
  expect(within(second).getByRole("button", { name: /复\s?制/ })).toHaveProperty("disabled", false);
});

test("复制 posts A10 and stays on the list; 删除 confirms, reads the head's ETag and deletes with it", async () => {
  server.use(
    http.post(custom(ALBUM_ID, "copy"), async ({ request }) => {
      await record(request);
      return HttpResponse.json({ ...albumHead(3), id: NEW_ID, name: "新手册（副本）" }, { status: 201 });
    }),
    http.get(`${LIST}/${ALBUM_ID}`, () => HttpResponse.json(albumHead(3), { headers: { ETag: '"rev-7"' } })),
    http.delete(`${LIST}/${ALBUM_ID}`, async ({ request }) => {
      await record(request);
      rows = rows.slice(1);
      return new HttpResponse(null, { status: 204 });
    }),
  );
  const router = renderApp("/games/card-lab/albums");
  const list = await table();
  const first = (await list.findByText("新手册")).closest("tr") as HTMLElement;
  fireEvent.click(within(first).getByRole("button", { name: /复\s?制/ }));
  expect(await screen.findByText("已复制为「新手册（副本）」")).toBeDefined();
  expect(router.state.location.pathname).toBe("/games/card-lab/albums");

  fireEvent.click(within(first).getByRole("button", { name: /删\s?除/ }));
  const confirm = await screen.findByRole("tooltip");
  fireEvent.click(within(confirm).getByRole("button", { name: /^删\s?除$/ }));
  expect(await screen.findByText("已删除")).toBeDefined();
  expect(router.state.location.pathname).toBe("/games/card-lab/albums");
  expect(sent.map(({ method, ifMatch, body }) => ({ method, ifMatch, body }))).toEqual([
    { method: "POST", ifMatch: null, body: {} },
    { method: "DELETE", ifMatch: '"rev-7"', body: null },
  ]);
  await waitFor(() => expect(screen.queryByText("新手册")).toBeNull());
});

test("a failed delete shows the problem's title", async () => {
  server.use(
    http.get(`${LIST}/${ALBUM_ID}`, () => HttpResponse.json(albumHead(3), { headers: { ETag: '"rev-7"' } })),
    http.delete(`${LIST}/${ALBUM_ID}`, () => problem(409, "ALBUM_DELETED", "册已删除")),
  );
  renderApp("/games/card-lab/albums");
  const first = (await (await table()).findByText("新手册")).closest("tr") as HTMLElement;
  fireEvent.click(within(first).getByRole("button", { name: /删\s?除/ }));
  fireEvent.click(within(await screen.findByRole("tooltip")).getByRole("button", { name: /^删\s?除$/ }));
  expect(await screen.findByText("册已删除")).toBeDefined();
});

test("j / k move the highlight through the rows and Enter opens the album", async () => {
  const router = renderApp("/games/card-lab/albums");
  await (await table()).findByText("新手册");
  fireEvent.keyDown(document.body, { key: "j" });
  fireEvent.keyDown(document.body, { key: "j" });
  await waitFor(() => expect(document.activeElement?.getAttribute("data-row-key")).toBe(OTHER_ID));
  (document.activeElement as HTMLElement).blur();
  fireEvent.keyDown(document.body, { key: "Enter" });
  await waitFor(() => expect(router.state.location.pathname).toBe(`/games/card-lab/albums/${OTHER_ID}`));
});
