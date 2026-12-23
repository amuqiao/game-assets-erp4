// 音频试听（ADR-0042 §12，M11 阶段 3a）：全页一个共用 `<audio>`，同一时刻只响一个；件详情原件区有波形属性时是大波形、
// 没有时只有时间条；素材库空格试听高亮行；关抽屉、卸载即停。jsdom 没有媒体播放，`play` / `pause` / `paused` 在这里替身，
// 播放状态靠它们发的 `play` / `pause` 事件走，同浏览器一样。
import type { components } from "@erp4/api-types";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { type ReactNode, useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AudioListenProvider } from "../src/components/content/audio-listen.tsx";
import { AudioPlayer } from "../src/components/content/audio-player.tsx";
import { AudioToggle } from "../src/components/content/audio-toggle.tsx";
import { page } from "./fixtures.ts";
import { CARD_ITEM, CARD_LADDER, cardRow, itemId } from "./item-fixtures.ts";
import { stubMedia } from "./media.ts";
import { server } from "./msw.ts";
import { renderApp } from "./render.tsx";

type Schemas = components["schemas"];

let media: ReturnType<typeof stubMedia>;
beforeEach(() => {
  media = stubMedia();
});
afterEach(() => vi.restoreAllMocks());

const audios = () => [...document.querySelectorAll("audio")];
const lit = (name: string) => screen.queryByRole("button", { name: `暂停 ${name}` }) !== null;
const wrap = (node: ReactNode) => render(<AudioListenProvider>{node}</AudioListenProvider>);
const PEAKS = Array.from({ length: 96 }, (_, i) => (i % 8) / 8);

test("one shared <audio> that loads nothing until asked; playing B stops A", () => {
  wrap(
    <>
      <AudioToggle src="/a.wav" label="A" />
      <AudioToggle src="/b.wav" label="B" />
    </>,
  );
  expect(audios()).toHaveLength(1);
  expect(audios()[0]?.getAttribute("preload")).toBe("none");
  expect(audios()[0]?.getAttribute("src")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "播放 A" }));
  expect(audios()[0]?.getAttribute("src")).toBe("/a.wav");
  expect(lit("A")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "播放 B" }));
  expect(audios()).toHaveLength(1);
  expect(audios()[0]?.getAttribute("src")).toBe("/b.wav");
  expect(lit("A")).toBe(false);
  expect(lit("B")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "暂停 B" }));
  expect(lit("B")).toBe(false);
});

test("a toggle's click does not reach the row around it", () => {
  const onRow = vi.fn();
  wrap(
    // biome-ignore lint/a11y/noStaticElementInteractions: a stand-in for a clickable table row
    // biome-ignore lint/a11y/useKeyWithClickEvents: same
    <div onClick={onRow}>
      <AudioToggle src="/a.wav" label="A" />
    </div>,
  );
  fireEvent.click(screen.getByRole("button", { name: "播放 A" }));
  expect(onRow).not.toHaveBeenCalled();
});

/** A page that can drop one of its sounds' parts, as closing a drawer does. */
function Closable({ children }: { readonly children: ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      {open ? children : null}
      <button type="button" onClick={() => setOpen(false)}>
        close
      </button>
    </>
  );
}

test("a part that goes away stops its own sound only", () => {
  wrap(
    <>
      <Closable>
        <AudioToggle src="/a.wav" label="A" />
      </Closable>
      <AudioToggle src="/b.wav" label="B" />
    </>,
  );
  fireEvent.click(screen.getByRole("button", { name: "播放 B" }));
  fireEvent.click(screen.getByRole("button", { name: "close" }));
  expect(media.pause).not.toHaveBeenCalled();
  expect(lit("B")).toBe(true);
});

test("closing the player stops what it plays", () => {
  wrap(
    <Closable>
      <AudioPlayer src="/a.wav" label="A" peaks={PEAKS} defaultLoop={false} />
    </Closable>,
  );
  fireEvent.click(screen.getByRole("button", { name: "播放 A" }));
  expect(lit("A")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "close" }));
  expect(media.pause).toHaveBeenCalledTimes(1);
  expect(media.state.paused).toBe(true);
});

test("without a waveform the player is only a time bar; with one it is the waveform, and clicking it seeks", () => {
  const { unmount } = wrap(<AudioPlayer src="/a.wav" label="A" peaks={null} defaultLoop={false} />);
  expect(screen.getByRole("slider", { name: "时间条" })).toBeTruthy();
  expect(screen.queryByRole("img", { name: "波形" })).toBeNull();
  unmount();

  wrap(<AudioPlayer src="/a.wav" label="A" peaks={PEAKS} defaultLoop={false} />);
  expect(screen.queryByRole("slider", { name: "时间条" })).toBeNull();
  const wave = screen.getByRole("img", { name: "波形" });
  vi.spyOn(wave, "getBoundingClientRect").mockReturnValue({ left: 0, width: 200 } as DOMRect);
  fireEvent.click(wave, { clientX: 100 });
  expect(audios()[0]?.getAttribute("src")).toBe("/a.wav");
  expect(lit("A")).toBe(true);
});

test("the player follows the sound's time and length", () => {
  wrap(<AudioPlayer src="/a.wav" label="A" peaks={PEAKS} defaultLoop={false} />);
  fireEvent.click(screen.getByRole("button", { name: "播放 A" }));
  const audio = audios()[0] as HTMLAudioElement;
  Object.defineProperty(audio, "duration", { configurable: true, value: 65 });
  Object.defineProperty(audio, "currentTime", { configurable: true, writable: true, value: 0 });
  fireEvent.loadedMetadata(audio);
  audio.currentTime = 30;
  fireEvent.timeUpdate(audio);
  expect(screen.getByText("0:30 / 1:05")).toBeTruthy();
});

test("short sounds show milliseconds and another sound does not reuse their duration", () => {
  wrap(
    <>
      <AudioPlayer src="/a.wav" label="A" peaks={PEAKS} defaultLoop={false} />
      <AudioPlayer src="/b.wav" label="B" peaks={null} defaultLoop={false} />
    </>,
  );
  expect(screen.getAllByText("0:00 / 时长待加载")).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: "播放 A" }));
  const audio = audios()[0] as HTMLAudioElement;
  Object.defineProperty(audio, "duration", { configurable: true, value: 0.318 });
  Object.defineProperty(audio, "currentTime", { configurable: true, writable: true, value: 0.127 });
  fireEvent.loadedMetadata(audio);
  fireEvent.timeUpdate(audio);
  expect(screen.getByText("127 ms / 318 ms")).toBeTruthy();
  expect(screen.getAllByText("0:00 / 时长待加载")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "播放 B" }));
  expect(screen.queryByText("127 ms / 318 ms")).toBeNull();
  expect(screen.getAllByText("0:00 / 时长待加载")).toHaveLength(2);
});

test("loop is on by default only when asked, marks the seam on the waveform, and can be switched", () => {
  const { unmount } = wrap(<AudioPlayer src="/a.wav" label="A" peaks={PEAKS} defaultLoop={false} />);
  expect(screen.getByRole("switch", { name: "循环" }).getAttribute("aria-checked")).toBe("false");
  expect(document.querySelector("[data-seam]")).toBeNull();
  unmount();

  wrap(<AudioPlayer src="/a.wav" label="A" peaks={PEAKS} defaultLoop />);
  const loop = screen.getByRole("switch", { name: "循环" });
  expect(loop.getAttribute("aria-checked")).toBe("true");
  expect(document.querySelector("[data-seam]")).not.toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "播放 A" }));
  expect(audios()[0]?.loop).toBe(true);
  fireEvent.click(loop);
  expect(audios()[0]?.loop).toBe(false);
  expect(document.querySelector("[data-seam]")).toBeNull();
});

// ---- 素材库与件详情 -------------------------------------------------------------------------------------------------

const attribute = (name: string, title: string, extra: Partial<Schemas["AttributeDeclaration"]>) =>
  ({
    name,
    title,
    type: "STRING",
    item_type: null,
    constraints: {},
    enum_values: null,
    required: true,
    source: "GIVEN",
    unit: null,
    description: null,
    key: false,
    ...extra,
  }) satisfies Schemas["AttributeDeclaration"];

const SOUND = {
  id: "sound",
  title: "音效",
  description: null,
  attributes: [
    attribute("title", "名称", {}),
    attribute("waveform", "波形", { type: "LIST", item_type: "DECIMAL", source: "MEASURED" }),
  ],
  title_attribute: "title",
  description_attribute: null,
  summary_attributes: null,
  media: {
    content: ["audio/wav"],
    report: null,
    max_bytes: null,
    fields: null,
    frames: null,
    waveform: "waveform",
    loop: null,
    nine_slice: null,
  },
  sources: [],
  appearance: { icon: "SOUND", color: "CYAN" },
  slot_attribute: null,
  slot_spec: null,
  importable: false,
  pending: null,
} satisfies Schemas["Product"];

const soundRow = (n: number, title: string, waveform: number[] | null): Schemas["ItemRow"] => ({
  ...cardRow(n, title, { element: "fire", rarity: "epic", cost: 1, power: 1 }),
  product_id: "sound",
  attributes: { title, ...(waveform === null ? {} : { waveform }) },
  media_type: "audio/wav",
});

const BANG = soundRow(1, "bang", PEAKS);
const NOTE = { ...cardRow(2, "note", { element: "fire", rarity: "epic", cost: 1, power: 1 }), product_id: "sound" };
const HISS = soundRow(3, "hiss", null);

beforeEach(() => {
  server.use(
    http.get("/api/games/card-lab/products", () => HttpResponse.json(page([SOUND]))),
    http.post(/\/api\/games\/card-lab\/items:search$/, async ({ request }) => {
      const body = (await request.json()) as { id?: string[] };
      const rows = [BANG, NOTE, HISS].filter((row) => body.id === undefined || body.id.includes(row.id));
      return HttpResponse.json({ ...page(rows), page_size: 50 });
    }),
    http.post(/\/api\/games\/card-lab\/items:count$/, () => HttpResponse.json({ groups: [], total: 3 })),
    http.get("/api/games/card-lab/grade-ladders/:productId", ({ params }) =>
      HttpResponse.json({ ...CARD_LADDER, product_id: String(params.productId), source: "NONE", grades: [] }),
    ),
    http.get("/api/games/card-lab/items/:id", ({ params }) => {
      const row = [BANG, HISS].find((r) => r.id === params.id);
      if (row === undefined) return HttpResponse.json({ title: "no" }, { status: 404 });
      return HttpResponse.json({
        ...CARD_ITEM,
        ...row,
        content: { sha256: "e".repeat(64), size_bytes: 10, media_type: "audio/wav" },
      });
    }),
    http.get("/api/games/card-lab/items/:id/lineage", () => HttpResponse.json({ nodes: [], edges: [] })),
  );
});

const press = (key: string) => fireEvent.keyDown(document.activeElement ?? document.body, { key });
/** Space as the browser sends it; false when the page took it over (`preventDefault`). */
const space = (target: Element | null = document.activeElement) =>
  fireEvent.keyDown(target ?? document.body, { key: " ", code: "Space" });

test("the library draws a waveform and a play button on audio items; playing one stops the other", async () => {
  const router = renderApp("/games/card-lab/items");
  fireEvent.click(await screen.findByRole("button", { name: "播放 bang" }));
  expect(audios()[0]?.getAttribute("src")).toBe(`/api/games/card-lab/items/${itemId(1)}/content`);
  // 点播放不打开件。
  expect(router.state.location.search).toEqual({});
  expect(screen.getAllByRole("img", { name: "波形" })).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "播放 hiss" }));
  expect(lit("bang")).toBe(false);
  expect(lit("hiss")).toBe(true);
  expect(audios()).toHaveLength(1);
});

test("Space plays the highlighted audio row and stops it again; a row that is not audio ignores it", async () => {
  renderApp("/games/card-lab/items");
  await screen.findByRole("button", { name: "播放 bang" });
  press("j");
  expect(space()).toBe(false);
  expect(lit("bang")).toBe(true);
  space();
  expect(lit("bang")).toBe(false);

  press("j");
  expect(document.activeElement?.getAttribute("data-row-key")).toBe(itemId(2));
  const calls = media.play.mock.calls.length;
  // 不是音频件：不响应，也不拦下浏览器的空格。
  expect(space()).toBe(true);
  expect(media.play).toHaveBeenCalledTimes(calls);
});

test("Space typed into the search box, or on a focused button, does not play the row", async () => {
  renderApp("/games/card-lab/items");
  await screen.findByRole("button", { name: "播放 bang" });
  press("j");
  const box = screen.getByRole("searchbox", { name: "搜索" });
  box.focus();
  space();
  expect(media.play).not.toHaveBeenCalled();
  (screen.getByRole("button", { name: "播放 hiss" }) as HTMLElement).focus();
  space();
  expect(media.play).not.toHaveBeenCalled();
});

test("the detail's original is a waveform when the product declares one and measured it, else only a time bar", async () => {
  renderApp(`/games/card-lab/items?open=item:${itemId(1)}`);
  const dialog = within(await screen.findByRole("dialog"));
  const original = within(await dialog.findByRole("region", { name: "原件" }));
  expect(original.getByRole("img", { name: "波形" })).toBeTruthy();
  expect(original.queryByRole("slider", { name: "时间条" })).toBeNull();
  expect(original.getByRole("switch", { name: "循环" }).getAttribute("aria-checked")).toBe("false");
  expect(original.getByText(/^音频 · /)).toBeTruthy();
});

test("without a waveform attribute the detail shows only a time bar", async () => {
  renderApp(`/games/card-lab/items?open=item:${itemId(3)}`);
  const original = within(await within(await screen.findByRole("dialog")).findByRole("region", { name: "原件" }));
  expect(original.getByRole("slider", { name: "时间条" })).toBeTruthy();
  expect(original.queryByRole("img", { name: "波形" })).toBeNull();
});

test("closing the drawer stops what its player plays", async () => {
  const router = renderApp(`/games/card-lab/items?open=item:${itemId(1)}`);
  const dialog = within(await screen.findByRole("dialog"));
  const original = within(await dialog.findByRole("region", { name: "原件" }));
  fireEvent.click(original.getByRole("button", { name: "播放 bang" }));
  expect(media.state.paused).toBe(false);
  fireEvent.keyDown(original.getByRole("button", { name: "暂停 bang" }), { key: "Escape" });
  await waitFor(() => expect(router.state.location.search).toEqual({}));
  await waitFor(() => expect(media.state.paused).toBe(true));
  expect(screen.queryByRole("button", { name: "暂停 bang" })).toBeNull();
});
