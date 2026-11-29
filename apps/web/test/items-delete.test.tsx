import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { beforeEach, expect, test } from "vitest";
import { auditRecords } from "./audit-fixtures.ts";
import { page } from "./fixtures.ts";
import {
  CARD_ITEM,
  CARD_LADDER,
  CARD_LINEAGE,
  CARD_ROWS,
  COUNTS_BY_GRADE,
  COUNTS_BY_PRODUCT,
  itemId,
} from "./item-fixtures.ts";
import { job, jobId } from "./job-fixtures.ts";
import { server } from "./msw.ts";
import { renderApp } from "./render.tsx";

const HOLDERS = [
  { kind: "ALBUM", id: "01b00000-0000-7000-8000-000000000001", name: "新手册" },
  { kind: "ITEM", id: itemId(10), name: "combo-1" },
] as const;

const holdersProblem = {
  type: "about:blank",
  title: "件还被引用，不能删除",
  status: 409,
  code: "ITEM_HAS_HOLDERS",
  request_id: "r",
  holders: [...HOLDERS],
};

let batchBodies: unknown[];
let deletes: { id: string; client: string | null }[];
let exports: { body: unknown; key: string | null }[];

beforeEach(() => {
  batchBodies = [];
  deletes = [];
  exports = [];
  server.use(
    http.post(/\/api\/games\/card-lab\/items:search$/, () => HttpResponse.json({ ...page(CARD_ROWS), page_size: 50 })),
    http.post(/\/api\/games\/card-lab\/items:count$/, async ({ request }) =>
      HttpResponse.json(
        ((await request.json()) as { group_by: string }).group_by === "PRODUCT" ? COUNTS_BY_PRODUCT : COUNTS_BY_GRADE,
      ),
    ),
    http.get("/api/games/card-lab/grade-ladders/:productId", () => HttpResponse.json(CARD_LADDER)),
    http.get("/api/games/card-lab/items/:id", () => HttpResponse.json(CARD_ITEM)),
    http.get("/api/games/card-lab/items/:id/lineage", () => HttpResponse.json(CARD_LINEAGE)),
    http.get(
      "/api/games/card-lab/items/:id/content",
      () => new HttpResponse("x", { headers: { "Content-Type": "text/plain" } }),
    ),
    http.post(/\/api\/games\/card-lab\/items:batch-delete$/, async ({ request }) => {
      batchBodies.push(await request.json());
      return HttpResponse.json(
        {
          results: [
            { id: itemId(2), status: 204 },
            { id: itemId(1), status: 409, problem: holdersProblem },
          ],
        },
        { status: 207 },
      );
    }),
    http.delete("/api/games/card-lab/items/:id", ({ params, request }) => {
      deletes.push({ id: String(params.id), client: request.headers.get("x-client") });
      return HttpResponse.json(holdersProblem, {
        status: 409,
        headers: { "Content-Type": "application/problem+json" },
      });
    }),
    http.post(/\/api\/games\/card-lab\/items:export$/, async ({ request }) => {
      exports.push({ body: await request.json(), key: request.headers.get("idempotency-key") });
      return HttpResponse.json(job(95, { type: "items.export", state: "QUEUED" }), { status: 202 });
    }),
    http.get(`/api/games/card-lab/jobs/${jobId(95)}`, () =>
      HttpResponse.json(
        job(95, {
          type: "items.export",
          result: {
            files: [
              {
                name: "件-1件.zip",
                media_type: "application/zip",
                size_bytes: 2048,
                expires_at: "2999-01-01T00:00:00.000Z",
              },
            ],
          },
        }),
      ),
    ),
  );
});

const rowCheckbox = async (title: string) => {
  const row = (await screen.findByText(title)).closest("tr");
  if (row === null) throw new Error(`no row ${title}`);
  return within(row).getByRole("checkbox");
};
const bar = async () => within(await screen.findByRole("region", { name: "批量操作" }));

test("batch delete sends the selection; a refused item lists its holders and stays selected", async () => {
  renderApp("/games/card-lab/items");
  fireEvent.click(await rowCheckbox("fire-21-1"));
  fireEvent.click(await rowCheckbox("water-31-2"));
  fireEvent.click((await bar()).getByRole("button", { name: /删除/ }));
  fireEvent.click(await screen.findByRole("button", { name: "删除" }));
  await waitFor(() => expect(batchBodies).toEqual([{ item_ids: [itemId(1), itemId(2)] }]));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText("成功 1 项，失败 1 项（仍保持选中）")).toBeDefined();
  expect(dialog.getByText("fire-21-1")).toBeDefined();
  expect(dialog.getByText("件还被引用，不能删除")).toBeDefined();
  expect(dialog.getByText("持有者：册「新手册」、件「combo-1」")).toBeDefined();
  fireEvent.click(dialog.getByRole("button", { name: "知道了" }));
  expect((await bar()).getByText("已选 1 项")).toBeDefined();
});

test("下载原件 submits the export Job with an idempotency key and offers its file once done", async () => {
  renderApp("/games/card-lab/items");
  fireEvent.click(await rowCheckbox("fire-21-1"));
  fireEvent.click((await bar()).getByRole("button", { name: /下载原件/ }));
  await waitFor(() => expect(exports).toHaveLength(1));
  expect(exports[0]?.body).toEqual({ item_ids: [itemId(1)] });
  expect(exports[0]?.key).toMatch(/^[0-9a-f-]{36}$/);
  const dialog = within(await screen.findByRole("dialog"));
  const link = await dialog.findByRole("link", { name: /件-1件\.zip/ });
  expect(link.getAttribute("href")).toBe(
    `/api/games/card-lab/jobs/${jobId(95)}/files/${encodeURIComponent("件-1件.zip")}`,
  );
});

test("删除 in the item's detail is confirmed; refused, it lists the holders; the detail lists its audit records", async () => {
  const auditQueries: URLSearchParams[] = [];
  server.use(
    http.get("/api/games/card-lab/audit-records", ({ request }) => {
      const query = new URL(request.url).searchParams;
      auditQueries.push(query);
      return HttpResponse.json(auditRecords("ITEM", itemId(1), "fire-21-1"));
    }),
  );
  renderApp(`/games/card-lab/items?open=%22item%3A${itemId(1)}%22`);
  const detail = within(await screen.findByRole("dialog"));
  const audit = within(await detail.findByRole("table", { name: "操作记录" }));
  expect(await audit.findByText("产出件")).toBeDefined();
  expect(auditQueries[0]?.getAll("object_kind")).toEqual(["ITEM"]);
  expect(auditQueries[0]?.get("object_id")).toBe(itemId(1));

  fireEvent.click(await detail.findByRole("button", { name: /删除/ }));
  fireEvent.click(await screen.findByRole("button", { name: "删除" }));
  await waitFor(() => expect(deletes).toEqual([{ id: itemId(1), client: "WORKBENCH" }]));
  const holders = within(await screen.findByRole("list", { name: "持有者" }));
  expect(holders.getByText("册「新手册」")).toBeDefined();
  expect(holders.getByText("件「combo-1」")).toBeDefined();
});
