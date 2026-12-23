import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "antd";
import { HttpResponse, http } from "msw";
import { beforeEach, expect, test, vi } from "vitest";
import type { ModelRender } from "../src/api/queries/model-renders.ts";
import { ItemThumb } from "../src/components/item/item-thumb.tsx";
import { ModelBatchActions } from "../src/pages/items/model-batch.tsx";
import { ModelExportDialog } from "../src/pages/items/model-export.tsx";
import { INITIAL_RECIPE } from "../src/pages/items/model-recipe-form.tsx";
import { ModelRenders } from "../src/pages/items/model-renders.tsx";
import { job } from "./job-fixtures.ts";
import { problem, server } from "./msw.ts";
import { trackQueryClient } from "./query-clients.ts";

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
  trackQueryClient(client);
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
        items: [{ ...record, recipe: { ...INITIAL_RECIPE, purpose: "RENDER" } }],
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
  fireEvent.click(await screen.findByRole("button", { name: "用作游戏图片" }));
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
        items: [{ ...record, recipe: { ...INITIAL_RECIPE, purpose: "RENDER" } }],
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
  fireEvent.click(await screen.findByRole("button", { name: "用作游戏图片" }));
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

const baked = {
  ...record,
  name: "首页小巴烘焙",
  recipe: {
    purpose: "BAKE",
    builder_id: "bus_builder",
    version: 3,
    source_sha256: "d".repeat(64),
    operation: "HOME_IMAGE",
    pixel_width: 1200,
    pixel_height: 900,
    original_item_id: "00000000-0000-4000-8000-000000000004",
  },
} satisfies ModelRender;
function serveRenders(items: ModelRender[]) {
  server.use(
    http.get(`${base}/items/:id/renders`, () =>
      HttpResponse.json({ items, page: 1, page_size: 12, total: items.length, cover_id: null }),
    ),
  );
}
test("baked records retain their name and provenance without camera or skin actions", async () => {
  serveRenders([baked]);
  show(<ModelRenders gameId="card-lab" modelId={model} title="小巴" deleted={false} />);
  expect(await screen.findByText("首页小巴烘焙")).toBeDefined();
  expect(screen.getByText("离线烘焙")).toBeDefined();
  expect(screen.getByText(/制作包 bus_builder · 版本 3 · 工序 HOME_IMAGE/)).toBeDefined();
  expect(screen.getByRole("link", { name: baked.recipe.original_item_id }).getAttribute("href")).toBe(
    `/games/card-lab/items/${baked.recipe.original_item_id}`,
  );
  fireEvent.click(screen.getByText("参数与来源"));
  expect(screen.getByText(/离线收据.*不证明生产环境可信/)).toBeDefined();
  expect(screen.queryByRole("button", { name: "重新渲染" })).toBeNull();
  expect(screen.queryByRole("button", { name: "用作游戏图片" })).toBeNull();
  expect(screen.getByRole("link", { name: "下载 PNG" }).getAttribute("href")).toBe(
    `${base}/items/${model}/renders/${result}/content`,
  );
  fireEvent.click(screen.getByRole("button", { name: "设为封面" }));
  await waitFor(() => expect(covers).toEqual([{ render_id: result }]));
  fireEvent.click(screen.getByRole("button", { name: "放大预览" }));
  expect(await screen.findByRole("dialog")).toBeDefined();
  expect(requests).toEqual([]);
});
test.each([
  { renderId: result, quotedId: `'${result}'` },
  { renderId: "render';$(echo injected)", quotedId: "'render'\\'';$(echo injected)'" },
])("bake reproduction quotes identifier %s and explains local trust requirements", async ({ renderId, quotedId }) => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  serveRenders([{ ...baked, id: renderId }]);
  try {
    show(<ModelRenders gameId="card-lab" modelId={model} title="小巴" deleted={false} />);
    fireEvent.click(await screen.findByText("参数与来源"));
    expect(screen.getByText(/本地复产须依次追加受信镜像 ID、封存目录、新输出目录/)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "复制复产命令" }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(
        `node modules/production/infrastructure/rebake.mjs 'card-lab' '${model}' ${quotedId}`,
      ),
    );
    expect(requests).toEqual([]);
  } finally {
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});
test("ordinary render reproduction prefills every original parameter and waits for submission", async () => {
  const recipe = { ...INITIAL_RECIPE, purpose: "RENDER" as const, yaw_deg: 72, pitch_deg: -15, pixel_width: 700 };
  serveRenders([{ ...record, recipe }]);
  show(<ModelRenders gameId="card-lab" modelId={model} title="小巴" deleted={false} />);
  fireEvent.click(await screen.findByRole("button", { name: "重新渲染" }));
  const dialog = await screen.findByRole("dialog");
  expect((within(dialog).getByLabelText("渲染名称") as HTMLInputElement).value).toBe(record.name);
  expect((within(dialog).getByLabelText("水平角度") as HTMLInputElement).value).toBe("72");
  expect(requests).toEqual([]);
  fireEvent.click(within(dialog).getByRole("button", { name: "开始渲染" }));
  await waitFor(() =>
    expect(requests).toEqual([{ type: "production.render_model", params: { model, name: record.name, recipe } }]),
  );
  fireEvent.click(screen.getByRole("button", { name: "新建渲染" }));
  const fresh = await screen.findByRole("dialog");
  expect((within(fresh).getByLabelText("渲染名称") as HTMLInputElement).value).toBe("斜侧面");
});
test("exports distinguish bake, preview and formal records and keep only chosen identifiers", async () => {
  const formal = {
    ...record,
    id: "00000000-0000-4000-8000-000000000005",
    recipe: { ...INITIAL_RECIPE, purpose: "RENDER" as const },
  };
  serveRenders([baked, { ...record, id: "00000000-0000-4000-8000-000000000006" }, formal]);
  show(<ModelExportDialog gameId="card-lab" models={[{ id: model, title: "小巴" }]} onClose={() => {}} />);
  const bake = await screen.findByRole("checkbox", { name: /首页小巴烘焙 · 离线烘焙/ });
  expect(screen.getByRole("checkbox", { name: /斜侧面效果 · 预览/ })).toBeDefined();
  expect(screen.getByRole("checkbox", { name: /斜侧面效果 · 正式出图/ })).toBeDefined();
  fireEvent.click(bake);
  fireEvent.click(screen.getByRole("button", { name: "导出 ZIP" }));
  await waitFor(() =>
    expect(requests).toEqual([
      { item_ids: [model], model_export: { kind: "HANDOFF", render_ids: [result], include_recipes: true } },
    ]),
  );
});

test("a pending reproduction keeps its dialog until admission and submits once", async () => {
  const admission = Promise.withResolvers<void>();
  serveRenders([record]);
  server.use(
    http.post(`${base}/jobs`, async ({ request }) => {
      requests.push(await request.json());
      await admission.promise;
      return HttpResponse.json(job(9, { state: "QUEUED" }), { status: 202 });
    }),
  );
  show(<ModelRenders gameId="card-lab" modelId={model} title="小巴" deleted={false} />);
  fireEvent.click(await screen.findByRole("button", { name: "重新渲染" }));
  fireEvent.click(screen.getByRole("button", { name: "开始渲染" }));
  try {
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(within(screen.getByRole("dialog")).queryByRole("button", { name: "Close" })).toBeNull();
    expect(screen.getByRole("button", { name: /开始渲染/ }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /开始渲染/ }));
    expect(requests).toHaveLength(1);
  } finally {
    admission.resolve();
  }
  await screen.findByText("渲染任务已受理");
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("an imported model gets the shared preview recipe only on explicit request", async () => {
  serveRenders([]);
  show(<ModelRenders gameId="card-lab" modelId={model} title="模型" deleted={false} />);
  const button = await screen.findByRole("button", { name: "生成默认预览" });
  expect(requests).toHaveLength(0);
  fireEvent.click(button);
  await waitFor(() =>
    expect(requests).toEqual([
      { type: "production.render_model", params: { model, name: "默认预览", recipe: INITIAL_RECIPE } },
    ]),
  );
});

test("official renders can be registered as single UI images without art classification", async () => {
  serveRenders([{ ...record, recipe: { ...INITIAL_RECIPE, purpose: "RENDER" } }]);
  server.use(
    http.get(`${base}/job-types`, () =>
      HttpResponse.json({
        items: [
          { type: "card.model_skin", params_schema: { properties: { usage: {} } } },
          {
            type: "card.model_ui",
            params_schema: { properties: { target_slot: { examples: ["home.badge"], description: "徽章" } } },
          },
        ],
        page: 1,
        page_size: 200,
        total: 1,
      }),
    ),
  );
  show(<ModelRenders gameId="card-lab" modelId={model} title="模型" deleted={false} />);
  fireEvent.click(await screen.findByRole("button", { name: "用作游戏图片" }));
  fireEvent.click(screen.getByRole("radio", { name: "游戏美术图" }));
  expect(screen.getByLabelText("用途")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "徽章" }));
  expect(screen.queryByRole("radio")).toBeNull();
  expect(screen.queryByLabelText("用途")).toBeNull();
  expect((screen.getByLabelText("目标槽") as HTMLInputElement).value).toBe("home.badge");
  fireEvent.click(screen.getByRole("button", { name: "登记界面图" }));
  await waitFor(() =>
    expect(requests).toEqual([
      { type: "card.model_ui", params: { model, render_id: result, target_slot: "home.badge" } },
    ]),
  );
});

test("a production bake points to its job rather than an offline command", async () => {
  serveRenders([baked]);
  show(<ModelRenders gameId="card-lab" modelId={model} producerJobId={result} title="模型" deleted={false} />);
  expect((await screen.findByRole("link", { name: "按建模任务参数再生产" })).getAttribute("href")).toContain(
    `from_job=${result}`,
  );
  expect(screen.queryByText(/rebake.mjs/)).toBeNull();
  expect(screen.queryByRole("button", { name: "用作游戏图片" })).toBeNull();
});

test("a baked image links to its published album for game delivery", async () => {
  serveRenders([baked]);
  server.use(
    http.get(`${base}/album-placements`, ({ request }) => {
      expect(new URL(request.url).searchParams.get("item_id")).toBe(baked.recipe.original_item_id);
      return HttpResponse.json({
        page: 1,
        page_size: 200,
        total: 2,
        items: ["PUBLISHED", "DRAFT"].map((album_state, i) => ({
          album_state,
          album: { kind: "ALBUM", id: String(i), name: i === 0 ? "已审车队" : "候选车队" },
          slot_index: 0,
          slot_id: "s",
          cell_id: "c",
          item_id: baked.recipe.original_item_id,
        })),
      });
    }),
  );
  show(<ModelRenders gameId="card-lab" modelId={model} title="小巴" deleted={false} />);
  expect((await screen.findByRole("link", { name: /已审车队/ })).getAttribute("href")).toBe(
    "/games/card-lab/albums/0?cell=c",
  );
  expect(screen.queryByRole("link", { name: /候选车队/ })).toBeNull();
});
