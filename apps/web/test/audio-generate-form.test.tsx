// 音频生成表单按所选模型的能力显示可填项（ADR-0042 §7，V3 的 `models`）：不支持的项不显示；已填了的不悄悄丢掉，
// 列出请用户清除。服务端的受理即拒是最终依据，这里只测表单的渲染。
import type { components } from "@erp4/api-types";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, expect, test } from "vitest";
import { jobType, page } from "./fixtures.ts";
import { server } from "./msw.ts";
import { renderApp } from "./render.tsx";

type AudioSettings = components["schemas"]["AudioSettings"];
type Capabilities = AudioSettings["models"][number]["capabilities"];

const NONE: Capabilities = {
  types: ["MUSIC"],
  max_image_references: 0,
  max_duration_ms: null,
  fixed_duration: false,
  output_formats: [],
  lyrics: false,
  sections: false,
  tempo_and_key: false,
  style: false,
  max_speakers: 0,
  voices: [],
  max_prompt_chars: 1000,
};
const RICH: Capabilities = {
  ...NONE,
  types: ["MUSIC", "SFX"],
  max_duration_ms: 180_000,
  output_formats: ["MP3", "WAV"],
  lyrics: true,
  sections: true,
  tempo_and_key: true,
};

const GENERATE = jobType("audio.make", "生成音频", {
  kind: "PRODUCTION",
  product_ids: ["card"],
  execution: "ORCHESTRATED",
  child_types: ["audio.generate"],
  params_schema: {
    type: "object",
    properties: {
      type: { title: "类型", type: "string", enum: ["SFX", "MUSIC", "VOICE"] },
      prompt: { title: "提示词", type: "string" },
      model: { title: "模型", type: "string" },
      duration_ms: { title: "时长（毫秒）", type: "integer" },
      lyrics: { title: "歌词", type: "string" },
      bpm: { title: "速度（BPM）", type: "integer" },
    },
    required: ["type", "prompt"],
    additionalProperties: false,
  },
});

const settings = (): AudioSettings => ({
  sfx: { provider: null, default_model: null },
  music: { provider: "GEMINI", default_model: "rich" },
  voice: { provider: null, default_model: null },
  revision: 1,
  providers: [
    {
      id: "GEMINI",
      title: "Gemini",
      configured: true,
      models: [
        { id: "rich", title: "丰富模型" },
        { id: "plain", title: "朴素模型" },
      ],
    },
  ],
  models: [
    { id: "rich", title: "丰富模型", capabilities: RICH },
    { id: "plain", title: "朴素模型", capabilities: NONE },
  ],
});

beforeEach(() => {
  server.use(
    http.get("/api/games/card-lab/job-types", () => HttpResponse.json(page([GENERATE]))),
    http.get("/api/games/card-lab/presets", () => HttpResponse.json(page([]))),
    http.get("/api/games/card-lab/audio-settings", () => HttpResponse.json(settings(), { headers: { ETag: '"a-1"' } })),
    http.post("/api/games/card-lab/jobs", () => HttpResponse.json({ ok: true })),
  );
});
afterEach(cleanup);

const form = () => within(screen.getByRole("group", { name: "参数" }));
const opened = () => screen.findByRole("group", { name: "参数" });
/** Picks an option of an antd select by its words. */
async function choose(label: string, option: string) {
  fireEvent.mouseDown(form().getByLabelText(label));
  fireEvent.click((await screen.findAllByTitle(option)).at(-1) as HTMLElement);
}
const URL = '/games/card-lab/production/new?product="card"&type="audio.make"';

test("the fields the type's default model cannot take are not shown; the ones it can are", async () => {
  renderApp(URL);
  await opened();
  // No type chosen yet: nothing is hidden. SFX has no pair, so nothing is hidden there either; MUSIC resolves the
  // default model (rich: lyrics, tempo, duration).
  expect(form().queryByLabelText("歌词")).not.toBeNull();
  await choose("类型", "MUSIC");
  expect(form().queryByLabelText("歌词")).not.toBeNull();
  expect(form().queryByLabelText("速度（BPM）")).not.toBeNull();
});

test("naming a model that cannot take them hides the fields; ones already filled are listed, not dropped, and can be cleared", async () => {
  renderApp(URL);
  await opened();
  await choose("类型", "MUSIC");
  fireEvent.change(form().getByLabelText("歌词"), { target: { value: "la la" } });
  fireEvent.change(form().getByLabelText("模型"), { target: { value: "plain" } });
  await waitFor(() => expect(form().queryByLabelText("歌词")).toBeNull());
  expect(form().queryByLabelText("速度（BPM）")).toBeNull();
  expect(form().queryByLabelText("时长（毫秒）")).toBeNull();
  // The filled lyrics are named, with the way out.
  expect(await screen.findByText(/朴素模型.*不支持已填的：歌词/)).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "清除这些项" }));
  await waitFor(() => expect(screen.queryByText(/不支持已填的/)).toBeNull());
  // Back to a model that can take them: the fields return empty.
  fireEvent.change(form().getByLabelText("模型"), { target: { value: "rich" } });
  expect(((await form().findByLabelText("歌词")) as HTMLInputElement).value).toBe("");
});
