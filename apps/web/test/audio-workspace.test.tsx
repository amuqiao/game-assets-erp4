import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { AudioWorkspaceView } from "../src/api/queries/audio-workspace.ts";
import { candidateKeys, matchesBatchDesign, setChoice, starSuggestions } from "../src/pages/audio/model.ts";
import { jobType, page } from "./fixtures.ts";
import { CARD_ITEM, itemId } from "./item-fixtures.ts";
import { job } from "./job-fixtures.ts";
import { stubMedia } from "./media.ts";
import { problem, server } from "./msw.ts";
import { renderApp } from "./render.tsx";

const cue = (key: string, name: string) => ({
  key,
  name,
  group: "动作",
  trigger: "按下测试动作",
  purpose: "确认操作",
  requirements: ["清楚"],
  avoid: ["尖锐"],
  acceptance: ["连续操作可辨认"],
});
const initial = (): AudioWorkspaceView => ({
  activation: "a".repeat(64),
  design: {
    schema_version: 1,
    game_id: "example",
    contract_id: "example",
    revision: 1,
    intent: "清楚的反馈",
    cues: [cue("sfx.one", "测试动作"), cue("sfx.two", "第二动作")],
  },
  workspace: {
    directions: [
      {
        id: "a",
        name: "木质",
        style: "温暖木质",
        cells: [{ key: "sfx.one", brief: "轻敲", items: [itemId(1), itemId(2)] }],
      },
    ],
    stars: [],
    combinations: [{ id: "mix", name: "试用组合", choices: [] }],
    reviews: [],
  },
  eligible_ids: [itemId(1), itemId(2)],
});
const audio = (n: number) => ({
  ...CARD_ITEM,
  id: itemId(n),
  product_id: "audio",
  title: `声音 ${n}`,
  media_type: "audio/wav",
  attributes: { target_slot: "sfx.one", duration_ms: 100, description: "柔和短音" },
});
let current: AudioWorkspaceView;
let media: ReturnType<typeof stubMedia>;
let writes: unknown[];
beforeEach(() => {
  current = initial();
  writes = [];
  media = stubMedia();
  server.use(
    http.get("/api/games/:game/job-types", () =>
      HttpResponse.json(page([jobType("example.audio_conform", "规整音频")])),
    ),
    http.get("/api/games/:game/audio-workspace", () => HttpResponse.json(current, { headers: { ETag: '"one"' } })),
    http.put("/api/games/:game/audio-workspace", async ({ request }) => {
      expect(request.headers.get("if-match")).toBe('"one"');
      const body = (await request.json()) as { activation: string; workspace: AudioWorkspaceView["workspace"] };
      expect(body.activation).toBe(current.activation);
      writes.push(body.workspace);
      current = { ...current, workspace: body.workspace };
      return HttpResponse.json(current, { headers: { ETag: '"one"' } });
    }),
    http.post("/api/games/:game/items:search", () => HttpResponse.json(page([audio(1), audio(2)]))),
  );
});
afterEach(() => vi.restoreAllMocks());

test("transport identifies the reference and displays hundredths alongside milliseconds for short sounds", async () => {
  current.eligible_ids = [itemId(1)];
  renderApp("/games/example/audio");
  fireEvent.click(await screen.findByRole("button", { name: "试听 声音 2" }));
  const footer = within(screen.getByRole("region", { name: "试听播放条" }));
  expect(footer.getByText("声音 2")).toBeTruthy();
  expect(footer.getByText("仅供试听")).toBeTruthy();
  const player = document.querySelector("audio");
  if (!player) throw new Error("missing player");
  vi.spyOn(player, "duration", "get").mockReturnValue(0.062993);
  fireEvent.loadedMetadata(player);
  player.currentTime = 0.024;
  fireEvent.timeUpdate(player);
  expect(footer.getByText("00:00.02 / 00:00.06")).toBeTruthy();
  expect(footer.getByText("24 / 63 ms")).toBeTruthy();
  fireEvent.ended(player);
  expect(footer.getByText("00:00.06 / 00:00.06")).toBeTruthy();
  expect(footer.getByText("63 / 63 ms")).toBeTruthy();
  fireEvent.click(footer.getByRole("button", { name: "重听" }));
  expect(player.currentTime).toBe(0);
});

test("transport pauses, locates without playing, resumes and stops at zero", async () => {
  const long = audio(1);
  long.attributes.duration_ms = 79000;
  server.use(http.post("/api/games/:game/items:search", () => HttpResponse.json(page([long, audio(2)]))));
  renderApp("/games/example/audio");
  fireEvent.click(await screen.findByRole("button", { name: "试听 声音 1" }));
  const footer = within(screen.getByRole("region", { name: "试听播放条" }));
  const player = document.querySelector("audio");
  if (!player) throw new Error("missing player");
  vi.spyOn(player, "duration", "get").mockReturnValue(79);
  fireEvent.loadedMetadata(player);
  player.currentTime = 12;
  fireEvent.timeUpdate(player);
  expect(footer.getByText("00:12.00 / 01:19.00")).toBeTruthy();
  fireEvent.click(footer.getByRole("button", { name: "暂停" }));
  expect(media.state.paused).toBe(true);
  const timeline = footer.getByRole("slider", { name: "试听进度" });
  fireEvent.keyDown(timeline, { key: "End", keyCode: 35 });
  fireEvent.keyUp(timeline, { key: "End", keyCode: 35 });
  expect(player.currentTime).toBe(79);
  expect(media.state.paused).toBe(true);
  fireEvent.keyDown(timeline, { key: "Home", keyCode: 36 });
  fireEvent.keyUp(timeline, { key: "Home", keyCode: 36 });
  fireEvent.click(footer.getByRole("button", { name: "继续播放" }));
  expect(media.state.paused).toBe(false);
  fireEvent.click(footer.getByRole("button", { name: "停止" }));
  expect(player.currentTime).toBe(0);
  expect(media.state.paused).toBe(true);
  expect(footer.getByText("00:00.00 / 01:19.00")).toBeTruthy();
});

test("matrix keeps favorite independent from choice and persists both through versioned API", async () => {
  renderApp("/games/example/audio");
  await screen.findByRole("button", { name: "收藏 声音 1" });
  fireEvent.click(screen.getByRole("button", { name: "收藏 声音 1" }));
  await waitFor(() => expect(current.workspace.stars).toEqual([itemId(1)]));
  expect(current.workspace.combinations[0]?.choices).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "试听 声音 2" }));
  expect(current.workspace.combinations[0]?.choices).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "选用这一声" }));
  await waitFor(() => expect(current.workspace.combinations[0]?.choices[0]?.item_id).toBe(itemId(2)));
  expect(writes).toHaveLength(2);
});

test("switching candidate and leaving the page stops the previous sound", async () => {
  const router = renderApp("/games/example/audio");
  fireEvent.click(await screen.findByRole("button", { name: "试听 声音 1" }));
  expect(document.querySelector("audio")?.getAttribute("src")).toContain(itemId(1));
  fireEvent.click(screen.getByRole("button", { name: "试听 声音 2" }));
  expect(document.querySelector("audio")?.getAttribute("src")).toContain(itemId(2));
  expect(media.pause).toHaveBeenCalled();
  await router.navigate({ to: "/games/$gameId/studios", params: { gameId: "example" } });
  await waitFor(() => expect(screen.queryByRole("heading", { name: "音频工作台" })).toBeNull());
  expect(media.state.paused).toBe(true);
});

test("stale write refreshes the workspace and displays the conflict without applying the star", async () => {
  server.use(
    http.put("/api/games/:game/audio-workspace", () => problem(412, "PRECONDITION_FAILED", "声音配置已由另一处修改")),
  );
  renderApp("/games/example/audio");
  fireEvent.click(await screen.findByRole("button", { name: "收藏 声音 1" }));
  await screen.findByText("声音配置已由另一处修改");
  expect(current.workspace.stars).toEqual([]);
  expect(writes).toHaveLength(0);
});

test("star suggestions respect explicit scope and preserve candidates from their design", () => {
  const workspace = initial().workspace;
  workspace.stars = [itemId(1), itemId(2)];
  expect(starSuggestions(workspace, ["sfx.two"], ["a"])).toEqual([{ key: "sfx.two", candidates: [] }]);
  expect(starSuggestions(workspace, ["sfx.one"], [])).toEqual([{ key: "sfx.one", candidates: [] }]);
  expect(starSuggestions(workspace, ["sfx.one"], ["a"])[0]?.candidates).toHaveLength(2);
  const candidate = candidateKeys(workspace)[0];
  expect(candidate).toBeDefined();
  if (candidate) expect(setChoice({ id: "mix", name: "组合", choices: [] }, candidate).choices).toEqual([candidate]);
});

test("an external source can be conformed in its matrix cell and the resulting item is retained", async () => {
  let submitted: unknown;
  const finished = job(90, {
    type: "example.audio_conform",
    state: "SUCCEEDED",
    result: { items: [{ item_id: itemId(3), rank: 1, recommended: false, matched: null }] },
  });
  server.use(
    http.post("/api/games/:game/jobs", async ({ request }) => {
      submitted = await request.json();
      return HttpResponse.json(finished, { status: 202 });
    }),
    http.get("/api/games/:game/jobs/:jobId", () => HttpResponse.json(finished)),
  );
  renderApp("/games/example/audio");
  await screen.findByRole("button", { name: "试听 声音 1" });
  fireEvent.click(screen.getByRole("button", { name: "管理候选" }));
  fireEvent.click((await screen.findAllByRole("button", { name: /^规整$/ }))[0] as HTMLElement);
  const conformButton = screen.getByRole("button", { name: "规整为本用途候选" });
  await waitFor(() => expect((conformButton as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(conformButton);
  fireEvent.click(await screen.findByRole("button", { name: "将规整结果加入本格候选" }));
  expect(submitted).toMatchObject({
    type: "example.audio_conform",
    params: {
      target_slot: "sfx.one",
      derived_from: [itemId(1)],
      selection: { start_ms: 0, end_ms: 100, fade_in_ms: 0, fade_out_ms: 0, loopable: false },
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "保存设计与候选" }));
  await waitFor(() => expect(current.workspace.directions[0]?.cells[0]?.items).toContain(itemId(3)));
});

test("restored batch stays bound to the exact contract and design used for production", () => {
  const view = initial();
  const direction = view.workspace.directions[0];
  if (!direction) throw new Error("test fixture missing direction");
  const basis = { activation: view.activation, style: direction.style, entries: [{ key: "sfx.one", brief: "轻敲" }] };
  expect(matchesBatchDesign(direction, view.activation, view.design.cues, basis)).toBe(true);
  expect(matchesBatchDesign(direction, "changed", view.design.cues, basis)).toBe(false);
  expect(matchesBatchDesign({ ...direction, style: "更软的声音" }, view.activation, view.design.cues, basis)).toBe(
    false,
  );
  expect(
    matchesBatchDesign(
      { ...direction, cells: [{ key: "sfx.one", brief: "连续滚动", items: [] }] },
      view.activation,
      view.design.cues,
      basis,
    ),
  ).toBe(false);
});

test("album apply reports an untouched audio change instead of claiming a matched preview", async () => {
  const combination = current.workspace.combinations[0];
  if (!combination) throw new Error("test fixture missing combination");
  combination.choices = [{ key: "sfx.one", item_id: itemId(2), direction_id: "a" }];
  const digest = "b".repeat(64);
  const albumId = "01b00000-0000-7000-8000-000000000001";
  const head = {
    id: albumId,
    name: "声音交付草稿",
    state: "DRAFT",
    manifest: { pack: "test", digest, contract_digest: digest },
    slots: [
      { id: "slot-one", target: "sfx.one" },
      { id: "slot-music", target: "music.bgm" },
    ],
  };
  let mutated = false;
  const snapshot = () => ({
    review_digest: mutated ? "after" : "before",
    review_album: { name: head.name, slots: [], notes: [] },
    actions: {},
    problems: [],
    cells: [
      {
        id: "cell-one",
        slot_id: "slot-one",
        product_id: "audio",
        item: { id: mutated ? itemId(2) : itemId(1), title: "原声", purged: false },
      },
      {
        id: "cell-music",
        slot_id: "slot-music",
        product_id: "audio",
        item: { id: itemId(mutated ? 5 : 4), title: "背景配乐", purged: false },
      },
    ],
  });
  server.use(
    http.get("/api/games/:game/exporters", () =>
      HttpResponse.json(
        page([
          {
            format: "assets",
            album_kind: "ASSETS",
            title: "素材",
            description: "",
            origin: "PLATFORM",
            contracts: [{ id: "example", version: 1, digest, slots: [] }],
          },
        ]),
      ),
    ),
    http.get("/api/games/:game/albums", () => HttpResponse.json(page([head]))),
    http.get("/api/games/:game/albums/:albumId", () => HttpResponse.json(head, { headers: { ETag: '"draft"' } })),
    http.get("/api/games/:game/albums/:albumId/cells", () => HttpResponse.json(snapshot())),
    http.post("/api/games/:game/albums/:albumId\\:set-cells", ({ request }) => {
      if (new URL(request.url).searchParams.get("validate_only") !== "true") mutated = true;
      return HttpResponse.json({ cells: [], sources: [] });
    }),
  );
  renderApp("/games/example/audio");
  fireEvent.click(await screen.findByRole("button", { name: "应用到册" }));
  fireEvent.mouseDown(screen.getByRole("combobox", { name: "目标素材册草稿" }));
  fireEvent.click(await screen.findByText("声音交付草稿", { selector: ".ant-select-item-option-content" }));
  const check = await screen.findByRole("button", { name: "预检 1 项变更" });
  await waitFor(() => expect((check as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(check);
  const confirm = screen.getByRole("button", { name: "确认应用到草稿" });
  await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(confirm);
  await screen.findByText("选定项已写入，但其他声音发生变化，请重新试听并核对完整组合");
  expect(screen.queryByText("选件已写入草稿，全套音频与预检一致")).toBeNull();
});

test("A/B compares in order without writing until the first explicit selection creates a mix", async () => {
  current.workspace.combinations = [];
  renderApp("/games/example/audio");
  fireEvent.click(await screen.findByRole("button", { name: "试听 声音 1" }));
  fireEvent.click(screen.getByRole("button", { name: "设当前为 A" }));
  fireEvent.click(screen.getByRole("button", { name: "试听 声音 2" }));
  fireEvent.click(screen.getByRole("button", { name: "A → B 连听" }));
  const player = document.querySelector("audio");
  if (!player) throw new Error("missing player");
  expect(player.getAttribute("src")).toContain(itemId(1));
  const footer = within(screen.getByRole("region", { name: "试听播放条" }));
  vi.useFakeTimers();
  try {
    fireEvent.ended(player);
    fireEvent.click(footer.getByRole("button", { name: "暂停" }));
    act(() => vi.runOnlyPendingTimers());
    expect(player.getAttribute("src")).toContain(itemId(1));
    fireEvent.click(footer.getByRole("button", { name: "继续播放" }));
    act(() => vi.runOnlyPendingTimers());
    expect(player.getAttribute("src")).toContain(itemId(2));
    expect(footer.getByText("A → B 2 / 2")).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
  expect(writes).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "选用这一声" }));
  await waitFor(() =>
    expect(current.workspace.combinations[0]?.choices).toEqual([
      { direction_id: "a", key: "sfx.one", item_id: itemId(2) },
    ]),
  );
  expect(writes).toHaveLength(1);
});
test("keyboard navigation skips empty cells, honors qualification and leaves other mixes intact", async () => {
  current.eligible_ids = [itemId(2)];
  const first = { key: "sfx.one", direction_id: "a", item_id: itemId(2) };
  current.workspace.combinations.unshift({ id: "other", name: "另一组合", choices: [first] });
  renderApp("/games/example/audio");
  fireEvent.click(await screen.findByRole("button", { name: "试听 声音 1" }));
  const grid = screen.getByRole("region", { name: "动作与设计方向" });
  fireEvent.keyDown(grid, { key: "Enter" });
  expect(writes).toHaveLength(0);
  fireEvent.keyDown(grid, { key: "ArrowRight" });
  expect(document.querySelector("audio")?.getAttribute("src")).toContain(itemId(2));
  fireEvent.keyDown(grid, { key: "Enter" });
  await waitFor(() => expect(current.workspace.combinations[1]?.choices).toEqual([first]));
  fireEvent.click(screen.getByRole("button", { name: "撤销选用" }));
  await waitFor(() => expect(current.workspace.combinations[1]?.choices).toEqual([]));
  expect(current.workspace.combinations[0]?.choices).toEqual([first]);
});

test("play errors remain visible after releasing the shared player and clear on retry", async () => {
  renderApp("/games/example/audio");
  fireEvent.click(await screen.findByRole("button", { name: "试听 声音 1" }));
  const player = document.querySelector("audio");
  if (!player) throw new Error("missing player");
  fireEvent.error(player);
  await screen.findByText(/声音播放失败/);
  expect(media.state.paused).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "试听 声音 2" }));
  expect(screen.queryByText(/声音播放失败/)).toBeNull();
});
test("the picker protects favorites and candidates used by other mixes", async () => {
  current.workspace.stars = [itemId(1)];
  current.workspace.combinations.unshift({
    id: "other",
    name: "另一组合",
    choices: [{ key: "sfx.one", direction_id: "a", item_id: itemId(2) }],
  });
  renderApp("/games/example/audio");
  await screen.findByRole("button", { name: "试听 声音 1" });
  fireEvent.click(screen.getByRole("button", { name: "管理候选" }));
  for (const label of ["已收藏，先取消收藏", "组合「另一组合」正在使用"]) {
    const row = (await screen.findByText(label)).closest("tr");
    expect(row?.querySelector("input")?.disabled).toBe(true);
  }
  expect(writes).toHaveLength(0);
});

test("cutting a clip opens the original directly and keeps selection independent", async () => {
  renderApp("/games/example/audio");
  fireEvent.click(await screen.findByRole("button", { name: "试听 声音 2" }));
  fireEvent.click(screen.getByRole("button", { name: "选段与规整" }));
  expect(await screen.findByText(`编辑音频 · ${initial().design.cues[0]?.name}`)).toBeTruthy();
  expect(media.state.paused).toBe(true);
  expect(await screen.findByRole("button", { name: "试听原声" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "播放选区" })).toBeTruthy();
  expect(screen.getByText("精确截取")).toBeTruthy();
  expect(screen.getByRole("checkbox", { name: "区间循环" })).toBeTruthy();
  expect(writes).toHaveLength(0);
});

test("duration advice marks a long take without shortening its initial selection", async () => {
  current.design.cues = current.design.cues.map((cue) => ({
    ...cue,
    ...(cue.key === "sfx.one" && { recommended_max_duration_ms: 145 }),
  }));
  const longer = {
    ...audio(1),
    attributes: { ...audio(1).attributes, duration_ms: 250, production_usage: "production" },
  };
  server.use(http.post("/api/games/:game/items:search", () => HttpResponse.json(page([longer, audio(2)]))));
  renderApp("/games/example/audio");
  fireEvent.click(await screen.findByRole("button", { name: "试听 声音 1" }));
  expect(screen.getByText("超过建议 145 ms，建议复听连发")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "选段与规整" }));
  expect(await screen.findByText("选区 250 ms")).toBeTruthy();
  expect(screen.getByText("建议不超过 145 ms，建议复听连续触发效果")).toBeTruthy();
  await waitFor(() => {
    expect((screen.getByRole("button", { name: "规整为本用途候选" }) as HTMLButtonElement).disabled).toBe(false);
  });
  expect(writes).toHaveLength(0);
});

test("reopening a clip restores the edit on its original without writing to the workspace", async () => {
  const previous = job(90, {
    type: "example.audio_conform",
    state: "SUCCEEDED",
    params: {
      derived_from: [itemId(1)],
      selection: { start_ms: 12, end_ms: 85, fade_in_ms: 3, fade_out_ms: 4, loopable: false },
    },
  });
  const clip = {
    ...audio(2),
    producer_job_id: previous.id,
    attributes: { ...audio(2).attributes, loopable: false, duration_ms: 73 },
  };
  server.use(
    http.get("/api/games/:game/jobs/:jobId", () => HttpResponse.json(previous)),
    http.post("/api/games/:game/items:search", () => HttpResponse.json(page([audio(1), clip]))),
  );
  renderApp("/games/example/audio");
  fireEvent.click(await screen.findByRole("button", { name: "试听 声音 2" }));
  fireEvent.click(screen.getByRole("button", { name: "选段与规整" }));
  await screen.findByText(/已从「声音 2」恢复原声/);
  for (const [label, value] of Object.entries({ "起点 A": 12, "终点 B": 85, 淡入: 3, 淡出: 4 })) {
    expect((screen.getByLabelText(`${label}毫秒`) as HTMLInputElement).value).toBe(String(value));
  }
  expect(writes).toHaveLength(0);
});
