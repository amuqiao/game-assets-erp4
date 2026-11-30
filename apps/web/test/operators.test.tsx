import type { components } from "@erp4/api-types";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { beforeEach, expect, test } from "vitest";
import { preferenceRows } from "../src/pages/operators/page.tsx";
import { ALLOCATORS } from "./album-fixtures.ts";
import { imageSettings } from "./image-fixtures.ts";
import { CARD_LAB_JOB_TYPES, DRAW, DRAW_BATCH } from "./job-fixtures.ts";
import { problem, server } from "./msw.ts";
import { renderApp } from "./render.tsx";

const SETTINGS = "/api/games/card-lab/image-settings";
const TEXT_SETTINGS = "/api/games/card-lab/text-settings";

type TextSettings = components["schemas"]["TextSettings"];
const textSettings = (
  revision: number,
  provider: TextSettings["provider"] = null,
  model: string | null = null,
): TextSettings => ({
  provider,
  default_model: model,
  revision,
  providers: [
    { id: "OPENAI", title: "OpenAI 文本", configured: false, models: [{ id: "gpt-6-luna", title: "GPT-6 Luna" }] },
    {
      id: "FAKE",
      title: "假供应商（免费）",
      configured: true,
      models: [{ id: "fake-schema", title: "按 schema 造实例" }],
    },
  ],
});
let storedText = { settings: textSettings(0), etag: '"t-0"' };
const textPuts: { ifMatch: string | null; body: unknown }[] = [];

/** The stored setting and its ETag; what each PUT sent. */
let stored = { settings: imageSettings(3), etag: '"rev-3"' };
const puts: { ifMatch: string | null; client: string | null; body: unknown }[] = [];
let reads = 0;

beforeEach(() => {
  stored = { settings: imageSettings(3), etag: '"rev-3"' };
  puts.length = 0;
  reads = 0;
  storedText = { settings: textSettings(0), etag: '"t-0"' };
  textPuts.length = 0;
  server.use(
    http.get(TEXT_SETTINGS, () => HttpResponse.json(storedText.settings, { headers: { ETag: storedText.etag } })),
    http.put(TEXT_SETTINGS, async ({ request }) => {
      const body = (await request.json()) as { provider: "FAKE" | "OPENAI"; default_model: string };
      const ifMatch = request.headers.get("If-Match");
      textPuts.push({ ifMatch, body });
      if (ifMatch !== storedText.etag) return problem(412, "PRECONDITION_FAILED", "设置已被修改");
      const revision = storedText.settings.revision + 1;
      storedText = { settings: textSettings(revision, body.provider, body.default_model), etag: `"t-${revision}"` };
      return HttpResponse.json(storedText.settings, { headers: { ETag: storedText.etag } });
    }),
    http.get("/api/games/card-lab/job-types", () => HttpResponse.json(CARD_LAB_JOB_TYPES)),
    http.get(SETTINGS, () => {
      reads += 1;
      return HttpResponse.json(stored.settings, { headers: { ETag: stored.etag } });
    }),
    http.put(SETTINGS, async ({ request }) => {
      const body = (await request.json()) as { provider: "FAKE" | "OPENAI"; default_model: string };
      const ifMatch = request.headers.get("If-Match");
      puts.push({ ifMatch, client: request.headers.get("X-Client"), body });
      if (ifMatch !== stored.etag) return problem(412, "PRECONDITION_FAILED", "设置已被修改");
      const revision = stored.settings.revision + 1;
      stored = { settings: imageSettings(revision, body.provider, body.default_model), etag: `"rev-${revision}"` };
      return HttpResponse.json(stored.settings, { headers: { ETag: stored.etag } });
    }),
  );
});

const section = async () => within(await screen.findByRole("region", { name: "生图供应商" }));
const choose = async (label: string, option: string) => {
  fireEvent.mouseDown((await section()).getByRole("combobox", { name: label }));
  const options = await screen.findAllByTitle(option);
  fireEvent.click(options.at(-1) as HTMLElement);
};

test("a preference serves the type declaring it and the batch running that type; allocators list their products", async () => {
  const rows = preferenceRows([DRAW, DRAW_BATCH]);
  expect(rows.map((row) => [row.title, row.isDefault, row.usedBy.map((t) => t.title)])).toEqual([
    ["最强优先", true, ["抽卡", "批量抽卡"]],
    ["最便宜优先", false, ["抽卡", "批量抽卡"]],
  ]);

  renderApp("/games/card-lab/operators");
  const preferences = within(await screen.findByRole("region", { name: "偏好" }));
  expect(await preferences.findByText("最强优先")).toBeDefined();
  expect(preferences.getAllByText("抽卡、批量抽卡")).toHaveLength(2);
  const allocators = within(screen.getByRole("region", { name: "分配算子" }));
  const [first] = ALLOCATORS.items;
  expect(await allocators.findByText(first?.title ?? "")).toBeDefined();
  expect(allocators.getAllByText("默认").length).toBeGreaterThan(0);
});

test("an unset provider says so; saving sends If-Match and shows the new setting", async () => {
  renderApp("/games/card-lab/operators");
  const view = await section();
  expect(await view.findByText("未设置")).toBeDefined();
  expect(view.getByText(/会买图的 Job 提交时就被拒绝/)).toBeDefined();
  const save = view.getByRole("button", { name: "保存" });
  expect(save.hasAttribute("disabled")).toBe(true);

  await choose("供应商", "假供应商（免费）");
  // Choosing a provider picks its first model.
  expect(view.getByTitle("Flare")).toBeDefined();
  await choose("默认模型", "Ember");
  await waitFor(() => expect(save.hasAttribute("disabled")).toBe(false));
  fireEvent.click(save);
  await waitFor(() =>
    expect(puts).toEqual([
      { ifMatch: '"rev-3"', client: "WORKBENCH", body: { provider: "FAKE", default_model: "ember" } },
    ]),
  );
  expect(await screen.findByText("已保存生图设置")).toBeDefined();
  expect(await view.findByText("假供应商（免费）", { selector: ".ant-descriptions *" })).toBeDefined();
  expect(view.getByText("Ember", { selector: ".ant-descriptions *" })).toBeDefined();
});

test("a 412 rereads the setting and the form starts again from it", async () => {
  renderApp("/games/card-lab/operators");
  await (await section()).findByText("未设置");
  // Someone else saved meanwhile: the page's ETag is stale.
  stored = { settings: imageSettings(4, "FAKE", "flare"), etag: '"rev-4"' };
  await choose("供应商", "假供应商（免费）");
  await choose("默认模型", "Ember");
  fireEvent.click((await section()).getByRole("button", { name: "保存" }));
  expect(await screen.findByText("生图设置刚被别处修改，已刷新为最新值，请重新确认")).toBeDefined();
  expect(puts[0]?.ifMatch).toBe('"rev-3"');
  await waitFor(() => expect(reads).toBe(2));
  const view = await section();
  expect(await view.findByText("Flare", { selector: ".ant-descriptions *" })).toBeDefined();
  // The form shows the stored values again, so there is nothing to save.
  expect(view.getByRole("button", { name: "保存" }).hasAttribute("disabled")).toBe(true);
});

test("a provider without its key names the environment variable, never a key, and cannot be saved", async () => {
  renderApp("/games/card-lab/operators");
  await (await section()).findByText("未设置");
  await choose("供应商", "OpenAI");
  const view = await section();
  expect(view.getByText("「OpenAI」的密钥未配置")).toBeDefined();
  expect(view.getByText(/需要在环境里设置 ERP4_OPENAI_API_KEY/)).toBeDefined();
  expect(view.getByRole("button", { name: "保存" }).hasAttribute("disabled")).toBe(true);
  expect(document.body.textContent).not.toMatch(/sk-/);
  expect(puts).toHaveLength(0);
});

test("the text model section sits beside the image one: unset, then FAKE / fake-schema saved under If-Match", async () => {
  renderApp("/games/card-lab/operators");
  const view = within(await screen.findByRole("region", { name: "文本模型" }));
  expect(await view.findByText("未设置")).toBeDefined();
  expect(view.getByText(/需要文本模型的 Job 提交时就被拒绝/)).toBeDefined();
  fireEvent.mouseDown(view.getByRole("combobox", { name: "供应商" }));
  fireEvent.click((await screen.findAllByTitle("假供应商（免费）")).at(-1) as HTMLElement);
  const save = view.getByRole("button", { name: "保存" });
  await waitFor(() => expect(save.hasAttribute("disabled")).toBe(false));
  fireEvent.click(save);
  await waitFor(() =>
    expect(textPuts).toEqual([{ ifMatch: '"t-0"', body: { provider: "FAKE", default_model: "fake-schema" } }]),
  );
  expect(await screen.findByText("已保存文本模型设置")).toBeDefined();
  expect(await view.findByText("按 schema 造实例", { selector: ".ant-descriptions *" })).toBeDefined();
  // The image section was not written.
  expect(puts).toHaveLength(0);
});
