import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { beforeEach, expect, test } from "vitest";
import { auditRecords } from "./audit-fixtures.ts";
import { page } from "./fixtures.ts";
import { CARD_ROWS } from "./item-fixtures.ts";
import { CARD_LAB_JOB_TYPES, DRAW_ATTEMPTS, DRAW_JOB, FAILED_JOB, job, jobId, RUNNING_JOB } from "./job-fixtures.ts";
import { server } from "./msw.ts";
import { renderApp } from "./render.tsx";

const HANDLEABLE = { allowed: true } as const;
/** Seven failed Jobs that can be marked handled, the last one refused by the server. */
const FAILED = Array.from({ length: 7 }, (_, n) =>
  job(20 + n, {
    type: "card_lab.combo_make",
    state: "FAILED",
    failure: { code: "X", title: "失败", hint: null, retryable: true },
    actions: { ...FAILED_JOB.actions, set_handled: HANDLEABLE },
  }),
);

let batches: { action: string; body: unknown }[];
let patches: { id: string; body: unknown; type: string | null }[];
let inFlight: number;
let maxInFlight: number;

const notHandleable = (id: string) =>
  HttpResponse.json(
    { type: "about:blank", title: "这个 Job 不能标记已处理", status: 409, code: "JOB_NOT_HANDLEABLE", request_id: id },
    { status: 409, headers: { "Content-Type": "application/problem+json" } },
  );

beforeEach(() => {
  batches = [];
  patches = [];
  inFlight = 0;
  maxInFlight = 0;
  server.use(
    http.get("/api/games/card-lab/job-types", () => HttpResponse.json(CARD_LAB_JOB_TYPES)),
    http.get("/api/games/card-lab/jobs", () => HttpResponse.json(page([DRAW_JOB, RUNNING_JOB, FAILED_JOB, ...FAILED]))),
    http.get("/api/games/card-lab/jobs/:id", ({ params }) =>
      HttpResponse.json([FAILED_JOB, ...FAILED].find((j) => j.id === params.id) ?? FAILED_JOB),
    ),
    http.get("/api/games/card-lab/jobs/:id/attempts", () => HttpResponse.json(DRAW_ATTEMPTS)),
    http.post(/\/api\/games\/card-lab\/items:search$/, () => HttpResponse.json({ ...page(CARD_ROWS), page_size: 200 })),
    http.post(/\/api\/games\/card-lab\/jobs:batch-retry$/, async ({ request }) => {
      batches.push({ action: "retry", body: await request.json() });
      return HttpResponse.json(
        {
          results: [
            { id: FAILED_JOB.id, status: 202 },
            {
              id: DRAW_JOB.id,
              status: 409,
              problem: {
                type: "about:blank",
                title: "Job 没有失败",
                status: 409,
                code: "JOB_NOT_RETRYABLE",
                request_id: "r",
              },
            },
          ],
        },
        { status: 207 },
      );
    }),
    http.post(/\/api\/games\/card-lab\/jobs:batch-cancel$/, async ({ request }) => {
      batches.push({ action: "cancel", body: await request.json() });
      return HttpResponse.json({ results: [{ id: RUNNING_JOB.id, status: 200 }] }, { status: 207 });
    }),
    http.patch("/api/games/card-lab/jobs/:id", async ({ params, request }) => {
      const id = String(params.id);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      patches.push({ id, body: await request.json(), type: request.headers.get("content-type") });
      // Let the other calls start before this one answers.
      await new Promise((resolve) => setTimeout(resolve, 0));
      inFlight -= 1;
      if (id === FAILED[6]?.id) return notHandleable(id);
      const found = FAILED.find((j) => j.id === id);
      return HttpResponse.json({ ...(found ?? FAILED_JOB), handled: true });
    }),
  );
});

const bar = async () => within(await screen.findByRole("region", { name: "批量操作" }));
const typeCell = (n: number) => jobId(n).slice(-6);

/** Selects the rows of `ids` (antd marks each row with its key). */
async function selectRows(ids: readonly string[]) {
  const table = within((await screen.findAllByRole("table"))[0] as HTMLElement);
  await table.findAllByRole("row");
  const rows = table.getAllByRole("row").slice(1);
  for (const row of rows) {
    const key = row.getAttribute("data-row-key");
    if (key !== null && ids.includes(key)) fireEvent.click(within(row).getByRole("checkbox"));
  }
}

test("批量重试 sends the selected Jobs at once; the refused one stays selected with its reason", async () => {
  renderApp("/games/card-lab/jobs");
  await selectRows([FAILED_JOB.id, DRAW_JOB.id]);
  const retry = (await bar()).getByRole("button", { name: /重试/ });
  expect(retry.hasAttribute("disabled")).toBe(false);
  fireEvent.click(retry);
  await waitFor(() => expect(batches).toEqual([{ action: "retry", body: { job_ids: [DRAW_JOB.id, FAILED_JOB.id] } }]));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText("重试结果")).toBeDefined();
  expect(dialog.getByText("成功 1 项，失败 1 项（仍保持选中）")).toBeDefined();
  expect(dialog.getByText(`抽卡 ${typeCell(1)}`)).toBeDefined();
  expect(dialog.getByText("Job 没有失败")).toBeDefined();
  fireEvent.click(dialog.getByRole("button", { name: "知道了" }));
  expect((await bar()).getByText("已选 1 项")).toBeDefined();
});

test("批量取消 is confirmed and enabled only while a selected Job can be canceled", async () => {
  renderApp("/games/card-lab/jobs");
  await selectRows([DRAW_JOB.id]);
  const cancel = (await bar()).getByRole("button", { name: /取消/ });
  expect(cancel.hasAttribute("disabled")).toBe(true);
  fireEvent.mouseEnter(cancel.parentElement as HTMLElement);
  expect(await screen.findByText("Job 已结束")).toBeDefined();
  await selectRows([RUNNING_JOB.id]);
  fireEvent.click((await bar()).getByRole("button", { name: /取消/ }));
  fireEvent.click(await screen.findByRole("button", { name: "取消 Job" }));
  await waitFor(() =>
    expect(batches).toEqual([{ action: "cancel", body: { job_ids: [DRAW_JOB.id, RUNNING_JOB.id] } }]),
  );
});

test("标记已处理 patches each Job, at most 5 at a time, and reports them like a batch", async () => {
  renderApp("/games/card-lab/jobs");
  await selectRows(FAILED.map((j) => j.id));
  fireEvent.click((await bar()).getByRole("button", { name: /标记已处理/ }));
  await waitFor(() => expect(patches).toHaveLength(7));
  expect(new Set(patches.map((p) => p.id))).toEqual(new Set(FAILED.map((j) => j.id)));
  expect(patches.every((p) => JSON.stringify(p.body) === '{"handled":true}')).toBe(true);
  expect(patches[0]?.type).toBe("application/merge-patch+json");
  expect(maxInFlight).toBeLessThanOrEqual(5);
  expect(maxInFlight).toBeGreaterThan(1);
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText("成功 6 项，失败 1 项（仍保持选中）")).toBeDefined();
  expect(dialog.getByText("这个 Job 不能标记已处理")).toBeDefined();
});

test("the Job's detail marks it handled and lists its audit records", async () => {
  server.use(
    http.get("/api/games/card-lab/audit-records", () =>
      HttpResponse.json(auditRecords("JOB", FAILED[0]?.id ?? "", "x")),
    ),
  );
  renderApp(`/games/card-lab/jobs?open=%22job%3A${FAILED[0]?.id}%22`);
  const detail = within(await screen.findByRole("dialog"));
  expect(await within(await detail.findByRole("table", { name: "操作记录" })).findByText("提交 Job")).toBeDefined();
  fireEvent.click(await screen.findByRole("button", { name: /标记已处理/ }));
  await waitFor(() => expect(patches.map((p) => p.body)).toEqual([{ handled: true }]));
});
