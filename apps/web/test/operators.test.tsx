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
type AudioSettings = components["schemas"]["AudioSettings"];
const capabilities = (types: AudioSettings["models"][number]["capabilities"]["types"]) => ({
  types,
  max_image_references: 0,
  max_duration_ms: null,
  fixed_duration: false,
  output_formats: ["WAV" as const],
  lyrics: false,
  sections: false,
  tempo_and_key: false,
  style: false,
  max_speakers: 0,
  voices: [],
  max_prompt_chars: 1000,
});
const AUDIO_SETTINGS = "/api/games/card-lab/audio-settings";
const audioSettings = (
  revision: number,
  sfx: AudioSettings["sfx"] = { provider: null, default_model: null },
  music: AudioSettings["music"] = { provider: null, default_model: null },
  voice: AudioSettings["voice"] = { provider: null, default_model: null },
): AudioSettings => ({
  sfx,
  music,
  voice,
  revision,
  models: [
    { id: "clip", title: "Clip", capabilities: capabilities(["MUSIC"]) },
    { id: "fake-tone", title: "合成音", capabilities: capabilities(["SFX", "MUSIC", "VOICE"]) },
  ],
  providers: [
    { id: "GEMINI", title: "Gemini", configured: false, models: [{ id: "clip", title: "Clip" }] },
    { id: "FAKE", title: "假供应商（免费）", configured: true, models: [{ id: "fake-tone", title: "合成音" }] },
  ],
});
let storedAudio = { settings: audioSettings(0), etag: '"a-0"' };
const audioPuts: { ifMatch: string | null; body: unknown }[] = [];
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
  storedAudio = { settings: audioSettings(0), etag: '"a-0"' };
  audioPuts.length = 0;
  server.use(
    http.get(AUDIO_SETTINGS, () => HttpResponse.json(storedAudio.settings, { headers: { ETag: storedAudio.etag } })),
    http.put(AUDIO_SETTINGS, async ({ request }) => {
      const body = (await request.json()) as Pick<AudioSettings, "sfx" | "music" | "voice">;
      const ifMatch = request.headers.get("If-Match");
      audioPuts.push({ ifMatch, body });
      if (ifMatch !== storedAudio.etag) return problem(412, "PRECONDITION_FAILED", "设置已被修改");
      const revision = storedAudio.settings.revision + 1;
      storedAudio = { settings: audioSettings(revision, body.sfx, body.music, body.voice), etag: `"a-${revision}"` };
      return HttpResponse.json(storedAudio.settings, { headers: { ETag: storedAudio.etag } });
    }),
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

test("the audio section keeps three pairs under one ETag: saved together, names only the key variable", async () => {
  renderApp("/games/card-lab/operators");
  const view = within(await screen.findByRole("region", { name: "音频供应商" }));
  const save = await view.findByRole("button", { name: "保存" });
  const pick = async (name: string, title: string) => {
    fireEvent.mouseDown(view.getByRole("combobox", { name }));
    fireEvent.click((await screen.findAllByTitle(title)).at(-1) as HTMLElement);
  };
  // A half pair (provider without a model) cannot be saved; choosing a provider fills its first model.
  await pick("音效供应商", "假供应商（免费）");
  await waitFor(() => expect(save.hasAttribute("disabled")).toBe(false));
  // A provider without its key names the variable, never a key, and cannot be saved.
  await pick("音乐供应商", "Gemini");
  expect(await view.findByText(/ERP4_GEMINI_API_KEY/)).toBeDefined();
  expect(save.hasAttribute("disabled")).toBe(true);
  await pick("音乐供应商", "假供应商（免费）");
  await pick("语音供应商", "假供应商（免费）");
  await waitFor(() => expect(save.hasAttribute("disabled")).toBe(false));
  fireEvent.click(save);
  await waitFor(() =>
    expect(audioPuts).toEqual([
      {
        ifMatch: '"a-0"',
        body: {
          sfx: { provider: "FAKE", default_model: "fake-tone" },
          music: { provider: "FAKE", default_model: "fake-tone" },
          voice: { provider: "FAKE", default_model: "fake-tone" },
        },
      },
    ]),
  );
  expect(await screen.findByText("已保存音频设置")).toBeDefined();
  expect(puts).toHaveLength(0);
});

test("a 412 on the audio section rereads it and starts the form again", async () => {
  renderApp("/games/card-lab/operators");
  const view = within(await screen.findByRole("region", { name: "音频供应商" }));
  await view.findByRole("button", { name: "保存" });
  for (const name of ["音效供应商", "音乐供应商"]) {
    fireEvent.mouseDown(view.getByRole("combobox", { name }));
    fireEvent.click((await screen.findAllByTitle("假供应商（免费）")).at(-1) as HTMLElement);
  }
  // Someone else saved meanwhile.
  storedAudio = {
    settings: audioSettings(
      1,
      { provider: "FAKE", default_model: "fake-tone" },
      { provider: "FAKE", default_model: "fake-tone" },
    ),
    etag: '"a-1"',
  };
  const save = view.getByRole("button", { name: "保存" });
  await waitFor(() => expect(save.hasAttribute("disabled")).toBe(false));
  fireEvent.click(save);
  expect(await screen.findByText(/音频设置刚被别处修改/)).toBeDefined();
  await waitFor(() => expect(view.getAllByText(/假供应商（免费） \/ 合成音/)).toHaveLength(2));
});
