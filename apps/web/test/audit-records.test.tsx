// 操作记录 (ADR-0036 §2, ADR-0021): the list under the URL's filters, the scope tabs, 按请求串联 and the object and Job
// links as filters, the before / after of a row, the export (U2) and the retention (U3 / U4).
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { beforeEach, expect, test, vi } from "vitest";
import { AUDIT_PAGE, FOREVER, PLATFORM_RECORD, REQUEST } from "./audit-fixtures.ts";
import { page } from "./fixtures.ts";
import { jobId } from "./job-fixtures.ts";
import { problem, server } from "./msw.ts";
import { renderApp } from "./render.tsx";
import { scheduleId } from "./schedule-fixtures.ts";

const lists: URLSearchParams[] = [];
const exports: URLSearchParams[] = [];
const saved: unknown[] = [];
let settings: { retention_days: number | null } = FOREVER;

beforeEach(() => {
  lists.length = 0;
  exports.length = 0;
  saved.length = 0;
  settings = FOREVER;
  server.use(
    http.get("/api/games/card-lab/audit-records", ({ request }) => {
      const query = new URL(request.url).searchParams;
      lists.push(query);
      if (query.get("scope") === "PLATFORM") return HttpResponse.json({ ...page([PLATFORM_RECORD]), page_size: 50 });
      return HttpResponse.json(AUDIT_PAGE);
    }),
    http.get("/api/games/card-lab/audit-records/export", ({ request }) => {
      const query = new URL(request.url).searchParams;
      exports.push(query);
      return new HttpResponse("﻿id,action\r\n", {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="audit-records-card-lab.csv"',
        },
      });
    }),
    http.get("/api/games/card-lab/audit-settings", () => HttpResponse.json(settings)),
    http.put("/api/games/card-lab/audit-settings", async ({ request }) => {
      const body = (await request.json()) as typeof settings;
      saved.push(body);
      settings = body;
      return HttpResponse.json(body);
    }),
  );
});

const table = async () => within(await screen.findByRole("table"));
const lastList = () => lists.at(-1);

test("the list shows each write with its action, object, source, changes and request; newest first", async () => {
  renderApp("/games/card-lab/audit-records");
  expect(await screen.findByRole("heading", { name: "操作记录" })).toBeDefined();
  const rows = await table();
  expect(await rows.findByText("修改定时")).toBeDefined();
  expect(rows.getByText("每日抽卡")).toBeDefined();
  expect(rows.getByText("定时生产")).toBeDefined();
  expect(rows.getByText("5 处")).toBeDefined();
  expect(rows.getByText("产出件")).toBeDefined();
  expect(rows.getAllByText("工作台")).toHaveLength(2);
  expect(rows.getByText(`Job ${jobId(1).slice(-6)}`)).toBeDefined();
  expect(rows.getAllByText(REQUEST.slice(-6))).toHaveLength(3);
  expect(lastList()?.get("sort")).toBe("-occurred_at");
  expect(lastList()?.get("page_size")).toBe("50");
  expect(lastList()?.has("scope")).toBe(false);
  expect(await screen.findByText("保留期：永久保留")).toBeDefined();
});

test("filters go to the server and show as chips; 清除全部 drops them", async () => {
  const router = renderApp("/games/card-lab/audit-records");
  await table();
  fireEvent.mouseDown(screen.getByRole("combobox", { name: "动作" }));
  fireEvent.click(await screen.findByTitle("提交 Job"));
  await waitFor(() => expect(lastList()?.getAll("action")).toEqual(["JOB_SUBMIT"]));
  fireEvent.mouseDown(screen.getByRole("combobox", { name: "对象种类" }));
  fireEvent.click(await screen.findByTitle("册"));
  await waitFor(() => expect(lastList()?.getAll("object_kind")).toEqual(["ALBUM"]));
  expect(router.state.location.search).toEqual({ action: ["JOB_SUBMIT"], kind: ["ALBUM"] });
  expect(screen.getByText("动作：提交 Job")).toBeDefined();
  expect(screen.getByText("对象种类：册")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "清除全部" }));
  await waitFor(() => expect(router.state.location.search).toEqual({}));
});

test("an object, a request and a Job are links that filter the log to them (按请求串联)", async () => {
  const router = renderApp("/games/card-lab/audit-records");
  const rows = await table();
  fireEvent.click(await rows.findByText("每日抽卡"));
  await waitFor(() => expect(lastList()?.get("object_id")).toBe(scheduleId(1)));
  expect(lastList()?.getAll("object_kind")).toEqual(["SCHEDULE"]);
  expect(screen.getByText(`对象 ${scheduleId(1).slice(-6)}`)).toBeDefined();

  fireEvent.click((await table()).getAllByText(REQUEST.slice(-6))[0] as HTMLElement);
  await waitFor(() => expect(lastList()?.get("request_id")).toBe(REQUEST));
  expect(screen.getByText(`同一请求 ${REQUEST.slice(-6)}`)).toBeDefined();

  fireEvent.click((await table()).getByText(`Job ${jobId(1).slice(-6)}`));
  await waitFor(() => expect(lastList()?.get("job_id")).toBe(jobId(1)));
  expect(router.state.location.search).toMatchObject({ request: REQUEST, job: jobId(1) });
});

test("a row unfolds into its before / after, field by field", async () => {
  renderApp("/games/card-lab/audit-records");
  const rows = await table();
  await rows.findByText("每日抽卡");
  // Only rows with changes unfold.
  const expanders = rows.getAllByRole("button", { name: /展开行|Expand row/ });
  expect(expanders).toHaveLength(2);
  fireEvent.click(expanders[0] as HTMLElement);
  const diff = within(await screen.findByRole("table", { name: "前后差异" }));
  expect(diff.getByText("rule › cron")).toBeDefined();
  expect(diff.getByText("0 9 * * *")).toBeDefined();
  expect(diff.getByText("30 8 * * 1,3,5")).toBeDefined();
  // A list changed as a whole; booleans as words; an absent side as （无）.
  expect(diff.getByText('["fire","water"]')).toBeDefined();
  expect(diff.getByText("是")).toBeDefined();
  expect(diff.getByText("否")).toBeDefined();
  expect(diff.getByText("（无）")).toBeDefined();
});

test("the 平台 tab lists the records without a game; they are always kept", async () => {
  const router = renderApp("/games/card-lab/audit-records");
  await table();
  fireEvent.click(screen.getByRole("tab", { name: "平台" }));
  await waitFor(() => expect(lastList()?.get("scope")).toBe("PLATFORM"));
  expect(router.state.location.search).toEqual({ scope: "PLATFORM" });
  expect(await (await table()).findByText("原件回收")).toBeDefined();
  expect(screen.getByText("平台记录永久保留")).toBeDefined();
  expect(screen.queryByRole("button", { name: "修改" })).toBeNull();
});

test("导出 downloads every record the filters match, in the chosen format", async () => {
  let blob: Blob | undefined;
  vi.spyOn(URL, "createObjectURL").mockImplementation((value) => {
    blob = value as Blob;
    return "blob:test";
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  let downloaded = "";
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    downloaded = this.download;
  });
  renderApp('/games/card-lab/audit-records?action=["SCHEDULE_UPDATE"]&source=["WORKBENCH"]');
  await table();
  fireEvent.mouseEnter(screen.getByRole("button", { name: /导出/ }));
  fireEvent.click(await screen.findByText("导出 CSV"));
  await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
  expect(downloaded).toBe("audit-records-card-lab.csv");
  expect(await (blob as Blob).text()).toContain("id,action");
  const query = exports.at(-1);
  expect(query?.get("format")).toBe("CSV");
  expect(query?.getAll("action")).toEqual(["SCHEDULE_UPDATE"]);
  expect(query?.getAll("source")).toEqual(["WORKBENCH"]);
  expect(query?.has("page")).toBe(false);
});

test("an export over the bound shows the server's reason and downloads nothing", async () => {
  server.use(
    http.get("/api/games/card-lab/audit-records/export", () =>
      problem(422, "AUDIT_EXPORT_TOO_LARGE", "导出的操作记录超过上限"),
    ),
  );
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  renderApp("/games/card-lab/audit-records");
  await table();
  fireEvent.mouseEnter(screen.getByRole("button", { name: /导出/ }));
  fireEvent.click(await screen.findByText("导出 JSON"));
  expect(await screen.findByText("导出的操作记录超过上限")).toBeDefined();
  expect(click).not.toHaveBeenCalled();
});

test("the retention is changed in a dialog: days within 7–3650, or forever", async () => {
  renderApp("/games/card-lab/audit-records");
  fireEvent.click(await screen.findByRole("button", { name: "修改" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect((dialog.getByLabelText("保留天数") as HTMLInputElement).disabled).toBe(true);
  fireEvent.click(dialog.getByLabelText("按天数保留"));
  const days = dialog.getByLabelText("保留天数") as HTMLInputElement;
  await waitFor(() => expect(days.disabled).toBe(false));
  fireEvent.change(days, { target: { value: "30" } });
  fireEvent.click(dialog.getByRole("button", { name: "保存" }));
  await waitFor(() => expect(saved).toEqual([{ retention_days: 30 }]));
  expect(await screen.findByText("保留期：保留 30 天")).toBeDefined();
});

test("a refused retention shows the server's field error on the days", async () => {
  server.use(
    http.put("/api/games/card-lab/audit-settings", () =>
      HttpResponse.json(
        {
          type: "about:blank",
          title: "参数不成立",
          status: 422,
          code: "VALIDATION_FAILED",
          request_id: "r",
          errors: [{ pointer: "/retention_days", code: "OUT_OF_RANGE", message: "保留天数须在 7–3650 之间" }],
        },
        { status: 422, headers: { "Content-Type": "application/problem+json" } },
      ),
    ),
  );
  settings = { retention_days: 365 };
  renderApp("/games/card-lab/audit-records");
  fireEvent.click(await screen.findByRole("button", { name: "修改" }));
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.click(dialog.getByRole("button", { name: "保存" }));
  expect(await dialog.findByText("保留天数须在 7–3650 之间")).toBeDefined();
});

test("a time range in the URL shows in the picker after a reload or from a shared link", async () => {
  const from = new Date(2026, 10, 20, 8, 30).toISOString();
  const to = new Date(2026, 10, 21, 18, 0).toISOString();
  renderApp(`/games/card-lab/audit-records?from=%22${from}%22&to=%22${to}%22`);
  await (await table()).findByText("修改定时");
  expect(lastList()?.get("occurred_at_from")).toBe(from);
  fireEvent.click(screen.getByRole("button", { name: /筛选/ }));
  const inputs = (await screen.findAllByLabelText("时间")) as HTMLInputElement[];
  expect(inputs.map((input) => input.value)).toEqual(["2026-11-20 08:30", "2026-11-21 18:00"]);
});
