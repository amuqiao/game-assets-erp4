import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { App } from "antd";
import { HttpResponse, http } from "msw";
import { beforeEach, expect, test } from "vitest";
import type { ModelRender } from "../src/api/queries/model-renders.ts";
import { ItemThumb } from "../src/components/item/item-thumb.tsx";
import { ModelBatchActions } from "../src/pages/items/model-batch.tsx";
import { ModelExportDialog } from "../src/pages/items/model-export.tsx";
import { INITIAL_RECIPE } from "../src/pages/items/model-recipe-form.tsx";
import { ModelRenders } from "../src/pages/items/model-renders.tsx";
import { job } from "./job-fixtures.ts";
import { problem, server } from "./msw.ts";

const model = "00000000-0000-4000-8000-000000000001";
const result = "00000000-0000-4000-8000-000000000002";
const base = "/api/games/card-lab";
const record: ModelRender = {
  id: result,
  model_id: model,
  name: "斜侧面效果",
  recipe: INITIAL_RECIPE,
  model_sha256: "a".repeat(64),
  image_id: `sha256:${"b".repeat(64)}`,
  content: { sha256: "c".repeat(64), size_bytes: 100, media_type: "image/png" },
  created_at: "2026-12-18T00:00:00Z",
};
const requests: unknown[] = [];
const covers: unknown[] = [];
function show(children: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <App>{children}</App>
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  requests.length = 0;
  covers.length = 0;
  server.use(
    http.get(`${base}/items/:id/renders`, () =>
      HttpResponse.json({ items: [record], page: 1, page_size: 12, total: 1, cover_id: null }),
    ),
    http.get(`${base}/render-presets`, () => HttpResponse.json({ presets: [] }, { headers: { etag: '"p1"' } })),
    http.put(`${base}/items/:id/render-cover`, async ({ request }) => {
      covers.push(await request.json());
      return new HttpResponse(null, { status: 204 });
    }),
    http.post(`${base}/jobs`, async ({ request }) => {
      requests.push(await request.json());
      return HttpResponse.json(job(9, { state: "QUEUED" }), { status: 202 });
    }),
    http.get(`${base}/jobs/:id`, () => HttpResponse.json(job(9, { state: "QUEUED" }))),
    http.post(`${base}/items:export`, async ({ request }) => {
      requests.push(await request.json());
      return HttpResponse.json(job(10, { state: "QUEUED" }), { status: 202 });
    }),
  );
});
test("viewing records and downloading do not render; a cover always names its model record", async () => {
  show(<ModelRenders gameId="card-lab" modelId={model} title="小巴" deleted={false} />);
  expect(await screen.findByText("斜侧面效果")).toBeDefined();
  expect(screen.getByRole("link", { name: "下载 PNG" }).getAttribute("href")).toBe(
    `${base}/items/${model}/renders/${result}/content`,
  );
  expect(requests).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "设为封面" }));
  await waitFor(() => expect(covers).toEqual([{ render_id: result }]));
});
test("render is an explicit form submit with the actual recipe", async () => {
  show(<ModelRenders gameId="card-lab" modelId={model} title="小巴" deleted={false} />);
  fireEvent.click(screen.getByRole("button", { name: "新建渲染" }));
  await screen.findByRole("combobox", { name: "共享渲染预设" });
  expect(requests).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "开始渲染" }));
  await waitFor(() =>
    expect(requests).toEqual([
      { type: "production.render_model", params: { model, name: "斜侧面", recipe: INITIAL_RECIPE } },
    ]),
  );
  expect(await screen.findByText("渲染任务已受理")).toBeDefined();
});
test("handoff export preserves explicit selections without generating missing views", async () => {
  show(<ModelExportDialog gameId="card-lab" models={[{ id: model, title: "小巴" }]} onClose={() => {}} />);
  const checkbox = await screen.findByRole("checkbox", { name: /斜侧面效果/ });
  expect(requests).toEqual([]);
  fireEvent.click(checkbox);
  fireEvent.click(screen.getByRole("button", { name: "导出 ZIP" }));
  await waitFor(() =>
    expect(requests).toEqual([
      { item_ids: [model], model_export: { kind: "HANDOFF", render_ids: [result], include_recipes: true } },
    ]),
  );
});
test("a model cover resolves to render PNG while ordinary items retain their original URL", () => {
  const view = show(
    <ItemThumb
      gameId="card-lab"
      thumbnail={{ item_id: model, render_id: result }}
      product={undefined}
      alt="小巴"
      size={96}
    />,
  );
  expect(screen.getByRole("img", { name: "小巴" }).getAttribute("src")).toBe(
    `${base}/items/${model}/renders/${result}/content`,
  );
  view.rerender(
    <ItemThumb gameId="card-lab" thumbnail={{ item_id: model }} product={undefined} alt="旧图" size={96} />,
  );
  expect(screen.getByRole("img", { name: "旧图" }).getAttribute("src")).toBe(`${base}/items/${model}/content`);
});

test("batch rendering reports a refused model and still submits the remaining models", async () => {
  const other = "00000000-0000-4000-8000-000000000003";
  server.use(
    http.post(`${base}/jobs`, async ({ request }) => {
      const body = (await request.json()) as { params: { model: string } };
      requests.push(body);
      return body.params.model === model
        ? problem(422, "VALIDATION_FAILED", "第一个模型不可渲染")
        : HttpResponse.json(job(9, { state: "QUEUED" }), { status: 202 });
    }),
  );
  show(
    <ModelBatchActions
      gameId="card-lab"
      models={[
        { id: model, title: "小巴一" },
        { id: other, title: "小巴二" },
      ]}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "批量渲染" }));
  fireEvent.click(await screen.findByRole("button", { name: "开始渲染" }));
  expect(await screen.findByText("第一个模型不可渲染")).toBeDefined();
  expect(await screen.findByText("任务已受理，查看进度")).toBeDefined();
  expect(requests).toHaveLength(2);
});
test("a stale shared preset is shown as a conflict without submitting any render", async () => {
  server.use(http.put(`${base}/render-presets`, () => problem(412, "PRECONDITION_FAILED", "预设已被修改，请重新读取")));
  show(<ModelRenders gameId="card-lab" modelId={model} title="小巴" deleted={false} />);
  fireEvent.click(screen.getByRole("button", { name: "新建渲染" }));
  const button = await screen.findByRole("button", { name: "保存为预设" });
  await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
  fireEvent.click(button);
  expect((await screen.findAllByText("预设已被修改，请重新读取")).length).toBeGreaterThan(0);
  expect(screen.getByRole("button", { name: "重新读取预设" })).toBeDefined();
  expect(requests).toEqual([]);
});

test("render retry reuses its admission key after a lost response and rotates after success", async () => {
  const keys: string[] = [];
  server.use(
    http.post(`${base}/jobs`, ({ request }) => {
      keys.push(request.headers.get("idempotency-key") ?? "");
      return keys.length === 1 ? HttpResponse.error() : HttpResponse.json(job(9, { state: "QUEUED" }), { status: 202 });
    }),
  );
  show(<ModelRenders gameId="card-lab" modelId={model} title="小巴" deleted={false} />);
  fireEvent.click(screen.getByRole("button", { name: "新建渲染" }));
  fireEvent.click(await screen.findByRole("button", { name: /开始渲染/ }));
  await waitFor(() => expect(keys).toHaveLength(1));
  await screen.findByText(/无法连接 api/);
  await waitFor(() => expect(screen.getByRole("button", { name: /开始渲染/ }).hasAttribute("disabled")).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: /开始渲染/ }));
  await screen.findByText("渲染任务已受理");
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
  expect(keys[0]).not.toBe("");
  fireEvent.click(screen.getByRole("button", { name: "新建渲染" }));
  fireEvent.click(await screen.findByRole("button", { name: /开始渲染/ }));
  await waitFor(() => expect(keys).toHaveLength(3));
  expect(keys[2]).not.toBe(keys[1]);
});
test("art registration submits only classification fields declared by the job", async () => {
  server.use(
    http.get(`${base}/items/:id/renders`, () =>
      HttpResponse.json({
        items: [{ ...record, recipe: { ...record.recipe, purpose: "RENDER" } }],
        page: 1,
        page_size: 12,
        total: 1,
        cover_id: null,
      }),
    ),
    http.get(`${base}/job-types`, () =>
      HttpResponse.json({
        items: [
          {
            type: "card.model_skin",
            params_schema: {
              properties: {
                usage: { type: "string", maxLength: 80 },
                theme: { type: "string", maxLength: 80 },
              },
            },
          },
        ],
        page: 1,
        page_size: 200,
        total: 1,
      }),
    ),
  );
  show(<ModelRenders gameId="card-lab" modelId={model} title="小巴" deleted={false} />);
  fireEvent.click(await screen.findByRole("button", { name: "生产为游戏美术图" }));
  fireEvent.change(screen.getByLabelText("目标槽"), { target: { value: "home.bus" } });
  fireEvent.change(await screen.findByLabelText("用途"), { target: { value: " 首页插画 " } });
  fireEvent.change(screen.getByLabelText("主题"), { target: { value: " 橘园海岸 " } });
  fireEvent.click(screen.getByRole("button", { name: "登记游戏美术图" }));
  await screen.findByText("渲染任务已受理");
  expect(requests).toEqual([
    {
      type: "card.model_skin",
      params: { model, render_id: result, target_slot: "home.bus", usage: "首页插画", theme: "橘园海岸" },
    },
  ]);
});
test("skin registration retry reuses its admission key after a lost response", async () => {
  const keys: string[] = [];
  server.use(
    http.get(`${base}/items/:id/renders`, () =>
      HttpResponse.json({
        items: [{ ...record, recipe: { ...record.recipe, purpose: "RENDER" } }],
        page: 1,
        page_size: 12,
        total: 1,
        cover_id: null,
      }),
    ),
    http.get(`${base}/job-types`, () =>
      HttpResponse.json({ items: [{ type: "card.model_skin" }], page: 1, page_size: 200, total: 1 }),
    ),
    http.post(`${base}/jobs`, ({ request }) => {
      keys.push(request.headers.get("idempotency-key") ?? "");
      return keys.length === 1 ? HttpResponse.error() : HttpResponse.json(job(9, { state: "QUEUED" }), { status: 202 });
    }),
  );
  show(<ModelRenders gameId="card-lab" modelId={model} title="小巴" deleted={false} />);
  fireEvent.click(await screen.findByRole("button", { name: "生产为游戏美术图" }));
  fireEvent.change(screen.getByLabelText("目标槽"), { target: { value: "home.bus" } });
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "登记游戏美术图" }).hasAttribute("disabled")).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "登记游戏美术图" }));
  await waitFor(() => expect(keys).toHaveLength(1));
  await screen.findByText(/无法连接 api/);
  expect(screen.queryByLabelText("用途")).toBeNull();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "登记游戏美术图" }).hasAttribute("disabled")).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "登记游戏美术图" }));
  await screen.findByText("渲染任务已受理");
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
  expect(keys[0]).not.toBe("");
});
test("batch retry keeps failed keys and skips models already admitted", async () => {
  const other = "00000000-0000-4000-8000-000000000003";
  const submitted: { model: string; key: string }[] = [];
  server.use(
    http.post(`${base}/jobs`, async ({ request }) => {
      const body = (await request.json()) as { params: { model: string } };
      submitted.push({ model: body.params.model, key: request.headers.get("idempotency-key") ?? "" });
      return submitted.length === 1
        ? HttpResponse.error()
        : HttpResponse.json(job(9, { state: "QUEUED" }), { status: 202 });
    }),
  );
  show(
    <ModelBatchActions
      gameId="card-lab"
      models={[
        { id: model, title: "小巴一" },
        { id: other, title: "小巴二" },
      ]}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "批量渲染" }));
  fireEvent.click(await screen.findByRole("button", { name: /开始渲染/ }));
  await screen.findByText("任务已受理，查看进度");
  await screen.findByText(/无法连接 api/);
  await waitFor(() => expect(screen.getByRole("button", { name: /开始渲染/ }).hasAttribute("disabled")).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: /开始渲染/ }));
  await waitFor(() => expect(submitted).toHaveLength(3));
  expect(submitted.map((s) => s.model)).toEqual([model, other, model]);
  expect(submitted[2]?.key).toBe(submitted[0]?.key);
  expect(submitted[0]?.key).not.toBe("");
});
