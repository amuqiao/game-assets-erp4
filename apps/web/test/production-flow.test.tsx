import type { components } from "@erp4/api-types";
import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ConfigProvider } from "antd";
import { HttpResponse, http } from "msw";
import type { ReactNode } from "react";
import { expect, test, vi } from "vitest";
import { createQueryClient } from "../src/app/app.tsx";
import { ProductionFlow } from "../src/components/production/production-flow.tsx";
import { JobProductionFlow } from "../src/pages/jobs/job-flow.tsx";
import { JobAttempts } from "../src/pages/jobs/job-process.tsx";
import { page } from "./fixtures.ts";
import { DRAW_ATTEMPTS, job } from "./job-fixtures.ts";
import { server } from "./msw.ts";
import { trackQueryClient } from "./query-clients.ts";

vi.mock("../src/components/production/production-flow-graph.tsx", () => ({
  default: ({ onSelect }: { onSelect: (key: string) => void }) => (
    <button type="button" onClick={() => onSelect("image")}>
      选择图像制作
    </button>
  ),
}));

type Flow = components["schemas"]["ProductionFlow"];
const FLOW: Flow = [
  { key: "draw", title: "原始选题", kind: "STEP", after: [] },
  { key: "image", title: "图像制作", kind: "CHILD", child_types: ["images.generate"], after: ["draw"], paid: true },
  { key: "restore", title: "格子还原", kind: "STEP", after: ["image"] },
];
function setup(node: ReactNode) {
  const client = createQueryClient();
  trackQueryClient(client);
  client.setDefaultOptions({ queries: { retry: false } });
  return render(
    <QueryClientProvider client={client}>
      <ConfigProvider theme={{ token: { motion: false } }}>{node}</ConfigProvider>
    </QueryClientProvider>,
  );
}

test("a linear plan shows ordered stages and possible paid work", () => {
  render(<ProductionFlow flow={FLOW} />);
  const plan = within(screen.getByRole("region", { name: "流程计划" }));
  expect(plan.getByText("图像制作")).toBeDefined();
  expect(plan.getByText("可能付费")).toBeDefined();
  expect(plan.queryByRole("button", { name: "查看流程图" })).toBeNull();
  expect(plan.queryByText("已完成")).toBeNull();
});

test("parallel stages remain independent in the plan", async () => {
  render(
    <ProductionFlow
      flow={[
        { key: "draw", title: "原始选题", kind: "STEP", after: [] },
        { key: "sprite", title: "角色层", kind: "CHILD", after: ["draw"], child_types: ["sprite"] },
        { key: "backdrop", title: "背景层", kind: "CHILD", after: ["draw"], child_types: ["backdrop"] },
        { key: "compose", title: "合成", kind: "CHILD", child_types: ["g.compose"], after: ["sprite", "backdrop"] },
      ]}
    />,
  );
  expect(screen.getByRole("button", { name: "查看流程图" })).toBeDefined();
  fireEvent.click(screen.getByText("背景层"));
  expect(await screen.findByText("依赖 原始选题")).toBeDefined();
  expect(screen.queryByText("依赖 角色层")).toBeNull();
});

test("execution binds only direct children and keeps missing stages unrecorded", async () => {
  const current = job(80, { attempt: 1, basis: { flow: FLOW }, child_count: 1 });
  const child = job(81, {
    type: "images.generate",
    root_job_id: current.id,
    parent_job_id: current.id,
    call_key: "image",
    state: "FAILED",
  });
  const grandchild = job(82, {
    type: "images.generate",
    root_job_id: current.id,
    parent_job_id: child.id,
    call_key: "nested",
  });
  server.use(
    http.get(`/api/games/card-lab/jobs/${current.id}/attempts`, () => HttpResponse.json(page([]))),
    http.get("/api/games/card-lab/jobs", ({ request }) =>
      HttpResponse.json(
        new URL(request.url).searchParams.get("page") === "1"
          ? { ...page([child]), total: 2 }
          : { ...page([grandchild]), total: 2, page: 2 },
      ),
    ),
  );
  const open = vi.fn();
  setup(<JobProductionFlow gameId="card-lab" job={current} open={open} from="当前任务" />);
  expect(await screen.findByText("失败 1")).toBeDefined();
  expect(screen.getAllByText("未记录执行")).toHaveLength(2);
  fireEvent.click(screen.getByText("图像制作"));
  expect(await screen.findByText("子任务当前状态，涵盖整个任务，可能被后续尝试复用")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "image · images.generate" }));
  expect(open).toHaveBeenCalledWith(`job:${child.id}`, "当前任务");
  expect(screen.queryByRole("button", { name: /nested/ })).toBeNull();
});

test("the timeline uses the frozen name and does not keep the previous job while the next loads", async () => {
  const first = job(90, { basis: { flow: [{ key: "shuffle", title: "受理时洗牌", kind: "STEP", after: [] }] } });
  const next = job(91);
  let finish: (() => void) | undefined;
  server.use(
    http.get(`/api/games/card-lab/jobs/${first.id}/attempts`, () => HttpResponse.json(DRAW_ATTEMPTS)),
    http.get(`/api/games/card-lab/jobs/${next.id}/attempts`, async () => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return HttpResponse.json(page([]));
    }),
  );
  const client = createQueryClient();
  trackQueryClient(client);
  client.setDefaultOptions({ queries: { retry: false } });
  const current = render(
    <QueryClientProvider client={client}>
      <JobAttempts gameId="card-lab" job={first} />
    </QueryClientProvider>,
  );
  expect(await screen.findByText("受理时洗牌")).toBeDefined();
  current.rerender(
    <QueryClientProvider client={client}>
      <JobAttempts gameId="card-lab" job={next} />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(finish).toBeDefined());
  expect(screen.queryByText("受理时洗牌")).toBeNull();
  finish?.();
  expect(await screen.findByText("还没有开始")).toBeDefined();
});

test("all attempt pages are loaded and stage evidence switches between attempts", async () => {
  const current = job(92, {
    attempt: 2,
    basis: { flow: [{ key: "shuffle", title: "冻结工序", kind: "STEP", after: [] }] },
  });
  const first = DRAW_ATTEMPTS.items[0];
  if (!first) throw Error("Missing attempt fixture");
  server.use(
    http.get(`/api/games/card-lab/jobs/${current.id}/attempts`, ({ request }) =>
      HttpResponse.json(
        new URL(request.url).searchParams.get("page") === "1"
          ? { ...page([first]), total: 2 }
          : { ...page([{ ...first, attempt: 2, state: "FAILED", steps: [] }]), total: 2, page: 2 },
      ),
    ),
  );
  setup(<JobProductionFlow gameId="card-lab" job={current} open={vi.fn()} from="任务" />);
  expect(await screen.findByText("未记录执行")).toBeDefined();
  fireEvent.mouseDown(screen.getByRole("combobox", { name: "步骤所属尝试" }));
  fireEvent.click(await screen.findByText("第 1 次", { selector: ".ant-select-item-option-content" }));
  await waitFor(() => expect(screen.queryByText("未记录执行")).toBeNull());
});

test("following child evidence from the graph closes the modal before navigation", async () => {
  const branched: Flow = [
    { key: "draw", title: "选题", kind: "STEP", after: [] },
    { key: "image", title: "制作", kind: "CHILD", after: ["draw"], child_types: ["images.generate"] },
    { key: "background", title: "背景", kind: "CHILD", child_types: ["g.background"], after: ["draw"] },
  ];
  const current = job(96, { basis: { flow: branched }, child_count: 1 });
  const child = job(97, {
    type: "images.generate",
    parent_job_id: current.id,
    root_job_id: current.id,
    call_key: "image",
  });
  server.use(
    http.get(`/api/games/card-lab/jobs/${current.id}/attempts`, () => HttpResponse.json(page([]))),
    http.get("/api/games/card-lab/jobs", () => HttpResponse.json(page([child]))),
  );
  const open = vi.fn();
  setup(<JobProductionFlow gameId="card-lab" job={current} open={open} from="本次制作" />);
  fireEvent.click(await screen.findByRole("button", { name: "查看流程图" }));
  const modal = within(await screen.findByRole("dialog", { name: "生产流程图" }));
  fireEvent.click(await modal.findByRole("button", { name: "选择图像制作" }));
  fireEvent.click(await modal.findByRole("button", { name: "image · images.generate" }));
  expect(open).toHaveBeenCalledWith(`job:${child.id}`, "本次制作");
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "生产流程图" })).toBeNull());
});
