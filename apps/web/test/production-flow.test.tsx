import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ConfigProvider } from "antd";
import { HttpResponse, http } from "msw";
import type { ReactNode } from "react";
import { expect, test, vi } from "vitest";
import { createQueryClient } from "../src/app/app.tsx";
import { JobOrchestration } from "../src/components/production/production-flow.tsx";
import type { ProductionFlowNode } from "../src/components/production/production-flow-types.ts";
import { JobProductionFlow } from "../src/pages/jobs/job-flow.tsx";
import { JobAttempts } from "../src/pages/jobs/job-process.tsx";
import { page } from "./fixtures.ts";
import { DRAW, DRAW_ATTEMPTS, job } from "./job-fixtures.ts";
import { server } from "./msw.ts";
import { trackQueryClient } from "./query-clients.ts";

vi.mock("../src/components/production/production-flow-graph.tsx", () => ({
  default: ({
    nodes,
    edges,
    onSelect,
  }: {
    edges?: unknown;
    nodes: readonly ProductionFlowNode[];
    onSelect: (key: string) => void;
  }) => (
    <div data-testid="connections" data-edges={JSON.stringify(edges)}>
      {nodes.map((n) => (
        <button type="button" key={n.key} aria-label={n.title} onClick={() => onSelect(n.key)}>
          {n.title}
          {n.summary}
        </button>
      ))}
    </div>
  ),
}));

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

test("production expands the registered child on demand without submitting a job", async () => {
  const root = { ...DRAW, type: "g.root", title: "生成卡组", steps: [], child_types: [DRAW.type] };
  render(<JobOrchestration gameId="card-lab" products={[]} job={root} types={[root, DRAW]} />);
  const graph = within(screen.getByRole("region", { name: "生产流程图" }));
  fireEvent.click(await graph.findByRole("button", { name: DRAW.title }));
  fireEvent.click(graph.getByRole("button", { name: "展开子任务编排" }));
  expect(await screen.findByRole("button", { name: "洗牌" })).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "返回上级任务" }));
  expect(await screen.findByRole("button", { name: "生成卡组" })).toBeDefined();
});

test("refreshing the same registered type replaces its checkpoints and callable children", async () => {
  const original = { ...DRAW, type: "g.root", title: "生成卡组", child_types: [DRAW.type] };
  const view = render(<JobOrchestration gameId="card-lab" products={[]} job={original} types={[original, DRAW]} />);
  const graph = within(screen.getByRole("region", { name: "生产流程图" }));
  expect(await graph.findByRole("button", { name: "洗牌" })).toBeDefined();
  const updated = { ...original, steps: [{ key: "paint", title: "绘制" }], child_types: [] };
  view.rerender(<JobOrchestration gameId="card-lab" products={[]} job={updated} types={[updated, DRAW]} />);
  expect(graph.getByRole("button", { name: "绘制" })).toBeDefined();
  expect(graph.queryByRole("button", { name: "洗牌" })).toBeNull();
  expect(graph.queryByRole("button", { name: DRAW.title })).toBeNull();
});

test("a recursive type has a separate child node and cannot expand into itself", async () => {
  const recursive = { ...DRAW, execution: "ORCHESTRATED" as const, child_types: [DRAW.type] };
  render(<JobOrchestration gameId="card-lab" products={[]} job={recursive} types={[recursive]} />);
  const [root, child] = await screen.findAllByRole("button", { name: DRAW.title });
  if (!root || !child) throw Error("Missing recursive node");
  fireEvent.click(root);
  fireEvent.click(child);
  expect(screen.getByRole("region", { name: "节点详情" })).toBeDefined();
  expect(screen.queryByRole("button", { name: "展开子任务编排" })).toBeNull();
});

test.each([0, 1, 2, 3, 4])("example choices stay separate from registered calls for %i scenes", async (count) => {
  const examples = Array.from({ length: count }, (_, index) => ({
    title: `场景 ${index + 1}`,
    params: { seed: index },
    diagram: { edges: [] },
  }));
  render(<JobOrchestration gameId="card-lab" products={[]} job={{ ...DRAW, examples }} types={[DRAW]} />);
  await screen.findByRole("region", { name: "生产流程图" });
  if (count === 0) {
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByText("示例场景")).toBeNull();
    expect(await screen.findByRole("button", { name: "洗牌" })).toBeDefined();
    return;
  }
  expect(screen.getByRole("tab", { name: "示例流程", selected: true })).toBeDefined();
  if (count === 1) {
    expect(screen.getByText("场景 1")).toBeDefined();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
  } else if (count <= 3) {
    expect(screen.getAllByRole("radio")).toHaveLength(count);
    expect(screen.queryByRole("combobox")).toBeNull();
  } else {
    fireEvent.mouseDown(screen.getByRole("combobox", { name: "示例场景" }));
    expect(await screen.findByText("场景 4", { selector: ".ant-select-item-option-content" })).toBeDefined();
    expect(screen.queryByText("登记调用关系", { selector: ".ant-select-item-option-content" })).toBeNull();
    fireEvent.click(screen.getByText("场景 4", { selector: ".ant-select-item-option-content" }));
  }
});

test("registered view clears scene details and restores the selected example when returning", async () => {
  const current = {
    ...DRAW,
    examples: [
      { title: "独立制作", params: { seed: 13 }, diagram: { edges: [] } },
      { title: "仅参数示例", params: { seed: 24 } },
    ],
  };
  render(<JobOrchestration gameId="card-lab" products={[]} job={current} types={[current]} />);
  let graph = within(screen.getByRole("region", { name: "生产流程图" }));
  fireEvent.click(await graph.findByRole("button", { name: DRAW.title }));
  expect(graph.getByRole("region", { name: "节点详情" })).toBeDefined();
  fireEvent.click(screen.getByRole("radio", { name: "仅参数示例" }));
  graph = within(screen.getByRole("region", { name: "生产流程图" }));
  expect(graph.queryByRole("region", { name: "节点详情" })).toBeNull();
  expect(graph.getByText(/此示例只提供参数/)).toBeDefined();
  fireEvent.click(screen.getByRole("tab", { name: "登记调用关系" }));
  graph = within(screen.getByRole("region", { name: "生产流程图" }));
  expect(screen.queryByRole("radio")).toBeNull();
  expect(screen.queryByText("示例参数")).toBeNull();
  expect(await graph.findByRole("button", { name: "洗牌" })).toBeDefined();
  fireEvent.click(screen.getByRole("tab", { name: "示例流程" }));
  expect((screen.getByRole("radio", { name: "仅参数示例" }) as HTMLInputElement).checked).toBe(true);
  expect(screen.getByText("示例参数")).toBeDefined();
});

test("refreshing examples replaces a removed selection and handles an empty catalogue", async () => {
  const first = { title: "旧示例", params: { seed: 1 }, diagram: { edges: [] } };
  const initial = { ...DRAW, examples: [first, { ...first, title: "随后移除" }] };
  const view = render(<JobOrchestration gameId="card-lab" products={[]} job={initial} types={[initial]} />);
  fireEvent.click(await screen.findByRole("radio", { name: "随后移除" }));
  const updated = { ...DRAW, examples: [{ ...first, title: "当前示例" }] };
  view.rerender(<JobOrchestration gameId="card-lab" products={[]} job={updated} types={[updated]} />);
  expect(screen.getByText("当前示例")).toBeDefined();
  expect(screen.queryByText("随后移除")).toBeNull();
  view.rerender(<JobOrchestration gameId="card-lab" products={[]} job={{ ...DRAW, examples: [] }} types={[DRAW]} />);
  expect(screen.queryByRole("tab")).toBeNull();
  expect(screen.queryByText("示例参数")).toBeNull();
  expect(await screen.findByRole("button", { name: "洗牌" })).toBeDefined();
});

test("execution binds only direct children without inventing missing stages", async () => {
  const current = job(80, { attempt: 1, child_count: 1 });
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
    call_key: "image",
  });
  server.use(
    http.get(`/api/games/card-lab/jobs/${current.id}/attempts`, () =>
      HttpResponse.json(
        page([
          {
            ...DRAW_ATTEMPTS.items[0],
            attempt: 1,
            topology: { nodes: [{ id: "call", call_key: "image" }], edges: [] },
          },
        ]),
      ),
    ),
    http.get("/api/games/card-lab/jobs", ({ request }) =>
      HttpResponse.json(
        new URL(request.url).searchParams.get("page") === "1"
          ? { ...page([child]), total: 2 }
          : { ...page([grandchild]), total: 2, page: 2 },
      ),
    ),
  );
  const open = vi.fn();
  setup(<JobProductionFlow gameId="card-lab" types={[DRAW]} job={current} open={open} from="当前任务" />);
  fireEvent.click(screen.getByRole("button", { name: "查看执行图" }));
  expect(await screen.findByText("失败 1")).toBeDefined();
  expect(screen.queryByText("洗牌")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "images.generate" }));
  expect(screen.getAllByRole("button", { name: "image · images.generate" })).toHaveLength(1);
  expect(screen.getByTestId("connections").getAttribute("data-edges")).toBe("[]");
  fireEvent.click(screen.getByRole("button", { name: "image · images.generate" }));
  expect(open).toHaveBeenCalledWith(`job:${child.id}`, "当前任务");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

test("parallel calls count distinct child jobs and keep the following call separate", async () => {
  const current = job(80, { attempt: 1, child_count: 3 });
  const children = ["x", "y", "after"].map((key, i) =>
    job(81 + i, {
      type: "images.generate",
      root_job_id: current.id,
      parent_job_id: current.id,
      call_key: key,
      state: "SUCCEEDED",
    }),
  );
  const topology = {
    nodes: [
      { id: "x", call_key: "x" },
      { id: "again", call_key: "x" },
      { id: "y", call_key: "y" },
      { id: "after", call_key: "after" },
    ],
    edges: ["x", "again", "y"].map((source) => ({ source, target: "after" })),
  };
  server.use(
    http.get(`/api/games/card-lab/jobs/${current.id}/attempts`, () =>
      HttpResponse.json(page([{ ...DRAW_ATTEMPTS.items[0], attempt: 1, topology }])),
    ),
    http.get("/api/games/card-lab/jobs", () => HttpResponse.json(page(children))),
  );
  setup(<JobProductionFlow gameId="card-lab" types={[DRAW]} job={current} open={vi.fn()} from="任务" />);
  fireEvent.click(screen.getByRole("button", { name: "查看执行图" }));
  expect(await screen.findByText("已完成 2")).toBeDefined();
  expect(screen.getByText("已完成 1")).toBeDefined();
  expect(screen.getByTestId("connections").getAttribute("data-edges")).toBe(
    JSON.stringify([{ source: "x", target: "after" }]),
  );
});

test("the timeline uses the actual step key and does not keep the previous job while the next loads", async () => {
  const first = job(90);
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
  expect(await screen.findByText("shuffle")).toBeDefined();
  current.rerender(
    <QueryClientProvider client={client}>
      <JobAttempts gameId="card-lab" job={next} />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(finish).toBeDefined());
  expect(screen.queryByText("shuffle")).toBeNull();
  finish?.();
  expect(await screen.findByText("还没有开始")).toBeDefined();
});

test("all attempt pages are loaded and stage evidence switches between attempts", async () => {
  const current = job(92, {
    attempt: 2,
  });
  const first = DRAW_ATTEMPTS.items[0];
  if (!first) throw Error("Missing attempt fixture");
  server.use(
    http.get(`/api/games/card-lab/jobs/${current.id}/attempts`, ({ request }) =>
      HttpResponse.json(
        new URL(request.url).searchParams.get("page") === "1"
          ? { ...page([first]), total: 2 }
          : {
              ...page([
                {
                  ...first,
                  attempt: 2,
                  state: "FAILED",
                  steps: [
                    { ...first.steps[0], name: "submitted-step", system_title: "提交子 Job art", state: "FAILED" },
                  ],
                  topology: { nodes: [{ id: "submit", step_index: 0 }], edges: [] },
                },
              ]),
              total: 2,
              page: 2,
            },
      ),
    ),
  );
  setup(<JobProductionFlow gameId="card-lab" types={[DRAW]} job={current} open={vi.fn()} from="任务" />);
  fireEvent.click(screen.getByRole("button", { name: "查看执行图" }));
  await screen.findByRole("button", { name: "提交子 Job art" });
  expect(screen.queryByRole("button", { name: /shuffle/ })).toBeNull();
  fireEvent.mouseDown(screen.getByRole("combobox", { name: "步骤所属尝试" }));
  fireEvent.click(await screen.findByText("第 1 次", { selector: ".ant-select-item-option-content" }));
  fireEvent.click(await screen.findByRole("button", { name: "洗牌 · shuffle" }));
  expect(screen.getByTestId("connections").getAttribute("data-edges")).toBe(JSON.stringify(first.topology.edges));
  expect(screen.queryByRole("button", { name: "开始" })).toBeNull();
  expect(screen.queryByRole("button", { name: "提交子 Job art" })).toBeNull();
  expect(screen.getByRole("region", { name: "节点详情" }).textContent).toContain("第 1 次尝试");
});
