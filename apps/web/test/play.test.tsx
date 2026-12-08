import type { components } from "@erp4/api-types";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { beforeEach, expect, test, vi } from "vitest";
import { fitScale, PlayHost, RESERVED_HEIGHT } from "../src/components/play/play-host.tsx";
import { page } from "./fixtures.ts";
import { CARD_LADDER, CARD_LINEAGE, CARD_ROWS, COUNTS_BY_GRADE, COUNTS_BY_PRODUCT, itemId } from "./item-fixtures.ts";
import { problem, server } from "./msw.ts";
import { LAN_ORIGIN, PLAYABLE_ITEM, PLAYER_ORIGIN, PLAYERS, PLAYERS_TWO_PLAY, playShare } from "./play-fixtures.ts";
import { renderApp } from "./render.tsx";

const PROTOCOL = "erp4.play/1";
const SHARES = /\/api\/games\/card-lab\/play-shares$/;

// ---- PlayHost ---------------------------------------------------------------------------------------------------------

const frameOf = (title: string) => screen.getByTitle(title) as HTMLIFrameElement;

/** Posts `data` to the page as if `source` had sent it. */
function post(source: Window | null, data: unknown) {
  act(() => {
    window.dispatchEvent(new MessageEvent("message", { data, source }));
  });
}

test("the frame is sandboxed to scripts only and starts loading", () => {
  render(<PlayHost src="http://127.0.0.1:5401/players/g/p.html#token=t" title="试玩器" until="READY" />);
  const frame = frameOf("试玩器");
  expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
  expect(frame.getAttribute("src")).toBe("http://127.0.0.1:5401/players/g/p.html#token=t");
  expect(screen.getByText("试玩器加载中")).toBeDefined();
});

test("only well-formed protocol messages from its own frame count", () => {
  const onReady = vi.fn();
  render(<PlayHost src="about:blank" title="试玩器" until="READY" onReady={onReady} />);
  const own = frameOf("试玩器").contentWindow;
  expect(own).not.toBeNull();
  // Another window (here the page itself) sending a valid message: ignored.
  post(window, { protocol: PROTOCOL, type: "SIZE", width: 480, height: 640 });
  post(window, { protocol: PROTOCOL, type: "READY" });
  // The frame sending malformed messages: ignored.
  post(own, { protocol: "erp3.play/1", type: "READY" });
  post(own, { protocol: PROTOCOL, type: "SIZE", width: -1, height: 640 });
  post(own, { protocol: PROTOCOL, type: "READY", extra: true });
  post(own, "READY");
  expect(frameOf("试玩器").style.height).toBe("360px");
  expect(onReady).not.toHaveBeenCalled();
  expect(screen.getByText("试玩器加载中")).toBeDefined();

  post(own, { protocol: PROTOCOL, type: "READY" });
  expect(onReady).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("试玩器加载中")).toBeNull();
});

test("SIZE sizes the frame", () => {
  render(<PlayHost src="about:blank" title="试玩器" until="READY" />);
  post(frameOf("试玩器").contentWindow, { protocol: PROTOCOL, type: "SIZE", width: 480, height: 640 });
  expect(frameOf("试玩器").style.height).toBe("640px");
  expect(frameOf("试玩器").style.width).toBe("480px");
});

test("a frame taller than the window shrinks to fit, width and height alike, centred in its column", () => {
  expect(fitScale({ width: 480, height: 640 }, 0, 700)).toBe((700 - RESERVED_HEIGHT) / 640);
  expect(fitScale({ width: 480, height: 640 }, 240, 2000)).toBe(0.5);
  expect(fitScale({ width: 200, height: 100 }, 1000, 2000)).toBe(1);
  const height = window.innerHeight;
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 700 });
  try {
    render(<PlayHost src="about:blank" title="试玩器" until="READY" />);
    post(frameOf("试玩器").contentWindow, { protocol: PROTOCOL, type: "SIZE", width: 480, height: 640 });
    const scale = (700 - RESERVED_HEIGHT) / 640;
    // The player keeps the size it reported; the frame is scaled as a whole inside a box of the scaled size.
    expect(frameOf("试玩器").style.height).toBe("640px");
    expect(frameOf("试玩器").style.transform).toBe(`scale(${scale})`);
    const box = frameOf("试玩器").parentElement as HTMLElement;
    expect(box.style.height).toBe(`${640 * scale}px`);
    expect(box.style.width).toBe(`${480 * scale}px`);
    expect(box.style.margin).toBe("0px auto");
  } finally {
    Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
  }
});

test("ERROR shows the player's problem and ends the loading state", () => {
  render(<PlayHost src="about:blank" title="试玩器" until="READY" />);
  post(frameOf("试玩器").contentWindow, {
    protocol: PROTOCOL,
    type: "ERROR",
    code: "PLAY_SHARE_NOT_FOUND",
    message: "分享不存在或已过期",
  });
  expect(screen.getByText("分享不存在或已过期")).toBeDefined();
  expect(screen.getByText("错误码 PLAY_SHARE_NOT_FOUND")).toBeDefined();
  expect(screen.queryByText("试玩器加载中")).toBeNull();
});

test("a preview waits for PREVIEW_DONE, not READY, and reports it", () => {
  const onPreviewDone = vi.fn();
  render(<PlayHost src="about:blank" title="预览" until="PREVIEW_DONE" onPreviewDone={onPreviewDone} />);
  const own = frameOf("预览").contentWindow;
  post(own, { protocol: PROTOCOL, type: "READY" });
  expect(screen.getByText("预览绘制中")).toBeDefined();
  post(own, { protocol: PROTOCOL, type: "PREVIEW_DONE" });
  expect(onPreviewDone).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("预览绘制中")).toBeNull();
});

test("the LAN QR code is an SVG of the LAN address, black on white; without one the reason shows", () => {
  const url = `${LAN_ORIGIN}/players/card-lab/play.html#token=abc`;
  const view = render(
    <PlayHost src="about:blank" title="试玩器" until="READY" lan={{ url, caption: "局域网有效至 某时" }} />,
  );
  const svg = screen.getByRole("img", { name: "局域网试玩二维码" });
  expect(svg.tagName.toLowerCase()).toBe("svg");
  const paths = [...svg.querySelectorAll("path")];
  expect(paths.some((p) => (p.getAttribute("d") ?? "").length > 100)).toBe(true);
  expect(paths.map((p) => p.getAttribute("fill"))).toEqual(expect.arrayContaining(["#000", "#fff"]));
  expect(screen.getByText("局域网有效至 某时")).toBeDefined();
  view.unmount();

  render(<PlayHost src="about:blank" title="试玩器" until="READY" lan={{ url: null, reason: "局域网试玩未开启" }} />);
  expect(screen.queryByLabelText("局域网试玩二维码")).toBeNull();
  expect(screen.getByText("局域网试玩未开启")).toBeDefined();
});

// ---- The item's 试玩 and 原件 · 图 -------------------------------------------------------------------------------------

/** Every P1 body and its headers, in order. */
const creations: { body: Record<string, unknown>; headers: Headers; answer: ReturnType<typeof playShare> }[] = [];
let previewCreatedAt: () => string = () => new Date().toISOString();

beforeEach(() => {
  creations.length = 0;
  previewCreatedAt = () => new Date().toISOString();
  server.use(
    http.post(/\/api\/games\/card-lab\/items:search$/, () => HttpResponse.json({ ...page(CARD_ROWS), page_size: 50 })),
    http.post(/\/api\/games\/card-lab\/items:count$/, async ({ request }) => {
      const body = (await request.json()) as { group_by?: string };
      return HttpResponse.json(body.group_by === "PRODUCT" ? COUNTS_BY_PRODUCT : COUNTS_BY_GRADE);
    }),
    http.get("/api/games/card-lab/grade-ladders/:productId", () => HttpResponse.json(CARD_LADDER)),
    http.get("/api/games/card-lab/players", () => HttpResponse.json(PLAYERS)),
    http.get("/api/games/card-lab/items/:id", ({ params }) =>
      params.id === itemId(1) ? HttpResponse.json(PLAYABLE_ITEM) : problem(404, "ITEM_NOT_FOUND", "件不存在"),
    ),
    http.get("/api/games/card-lab/items/:id/lineage", () => HttpResponse.json(CARD_LINEAGE)),
    http.get(
      "/api/games/card-lab/items/:id/content",
      () => new HttpResponse("fire-21-1 power=17", { headers: { "Content-Type": "text/plain" } }),
    ),
    http.post(SHARES, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      const n = creations.length + 1;
      const answer =
        body.purpose === "PLAY" ? playShare("PLAY", n, true) : playShare("PREVIEW", n, false, previewCreatedAt());
      creations.push({ body, headers: request.headers, answer });
      return HttpResponse.json(answer, { status: 201 });
    }),
  );
});

const drawer = async () => within(await screen.findByRole("dialog"));
/** The play dialog (in jsdom every antd dialog is labelled by the same test id, so it is found by its title). */
const playDialog = async () => {
  const dialog = (await screen.findByText("试玩：fire-21-1")).closest<HTMLElement>("[role=dialog]");
  if (dialog === null) throw new Error("the play dialog's title is not inside a dialog");
  return within(dialog);
};
const plays = () => creations.filter((c) => c.body.purpose === "PLAY");
const previews = () => creations.filter((c) => c.body.purpose === "PREVIEW");

test("试玩 creates a 2-hour PLAY share and opens it with the LAN QR code and its expiry", async () => {
  renderApp(`/games/card-lab/items?open=%22item%3A${itemId(1)}%22`);
  const detail = await drawer();
  const button = await detail.findByRole("button", { name: /试玩/ });
  await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
  // The M2 placeholder is gone.
  expect(screen.queryByText(/试玩随试玩分享接通/)).toBeNull();
  fireEvent.click(button);

  const dialog = await playDialog();
  const frame = dialog.getByTitle("试玩器：fire-21-1") as HTMLIFrameElement;
  expect(plays()).toHaveLength(1);
  expect(frame.getAttribute("src")).toBe(plays()[0]?.answer.play_url);
  expect(frame.getAttribute("src")?.startsWith(PLAYER_ORIGIN)).toBe(true);
  expect(dialog.getByRole("img", { name: "局域网试玩二维码" }).querySelector("path")).not.toBeNull();
  expect(dialog.getByText(/^局域网有效至 /)).toBeDefined();

  expect(plays()[0]?.body).toEqual({ item_id: itemId(1), player_id: "card_play", purpose: "PLAY", ttl_hours: 2 });
  expect(plays()[0]?.headers.get("x-client")).toBe("WORKBENCH");
  // P1 makes no Job: the contract asks no Idempotency-Key of it (ADR-0040 §1).
  expect(plays()[0]?.headers.get("idempotency-key")).toBeNull();
});

test("without a LAN address the dialog says how to turn the LAN listener on", async () => {
  server.use(
    http.post(SHARES, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      const answer = playShare(body.purpose === "PLAY" ? "PLAY" : "PREVIEW", creations.length + 1, false);
      creations.push({ body, headers: request.headers, answer });
      return HttpResponse.json(answer, { status: 201 });
    }),
  );
  renderApp(`/games/card-lab/items?open=%22item%3A${itemId(1)}%22`);
  const detail = await drawer();
  const button = await detail.findByRole("button", { name: /试玩/ });
  await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
  fireEvent.click(button);
  const dialog = await playDialog();
  expect(await dialog.findByText(/局域网试玩未开启：在 \.env 里设置 ERP4_PLAY_HOST=en0/)).toBeDefined();
  expect(dialog.queryByLabelText("局域网试玩二维码")).toBeNull();
});

test("a refused share shows the problem and opens nothing", async () => {
  server.use(
    http.post(SHARES, async ({ request }) => {
      const body = (await request.clone().json()) as Record<string, unknown>;
      return body.purpose === "PLAY" ? problem(409, "ITEM_DELETED", "件已删除") : undefined;
    }),
  );
  renderApp(`/games/card-lab/items?open=%22item%3A${itemId(1)}%22`);
  const detail = await drawer();
  const button = await detail.findByRole("button", { name: /试玩/ });
  await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
  fireEvent.click(button);
  expect(await screen.findByText("件已删除")).toBeDefined();
  expect(screen.queryByText("试玩：fire-21-1")).toBeNull();
});

/** Two PLAY players: P1 answers with the share of the player the body names. */
function twoPlayers(item: components["schemas"]["Item"] = PLAYABLE_ITEM) {
  server.use(
    http.get("/api/games/card-lab/players", () => HttpResponse.json(PLAYERS_TWO_PLAY)),
    http.get("/api/games/card-lab/items/:id", () => HttpResponse.json(item)),
    http.post(SHARES, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      const answer = { ...playShare("PLAY", creations.length + 1, true), player_id: String(body.player_id) };
      creations.push({ body, headers: request.headers, answer });
      return HttpResponse.json(answer, { status: 201 });
    }),
  );
}

test("with one PLAY player 试玩 is a plain button without the open-with arrow", async () => {
  renderApp(`/games/card-lab/items?open=%22item%3A${itemId(1)}%22`);
  const detail = await drawer();
  const button = await detail.findByRole("button", { name: /试玩/ });
  await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
  expect(detail.queryByRole("button", { name: "打开方式" })).toBeNull();
});

test("with several PLAY players the main button opens the first; the arrow opens the chosen one, titled by it", async () => {
  twoPlayers();
  renderApp(`/games/card-lab/items?open=%22item%3A${itemId(1)}%22`);
  const detail = await drawer();
  const main = await detail.findByRole("button", { name: /试玩/ });
  const arrow = await detail.findByRole("button", { name: "打开方式" });
  await waitFor(() => expect(main.hasAttribute("disabled")).toBe(false));
  fireEvent.click(main);
  const first = (await screen.findByText("试玩：fire-21-1（卡牌试玩）")).closest<HTMLElement>("[role=dialog]");
  expect(plays()[0]?.body.player_id).toBe("card_play");
  fireEvent.click(within(first as HTMLElement).getByRole("button", { name: "关闭" }));
  await waitFor(() => expect(screen.queryByText("试玩：fire-21-1（卡牌试玩）")).toBeNull());

  fireEvent.click(arrow);
  const menu = (await screen.findByRole("menuitem", { name: "卡牌试玩（默认）" })).closest<HTMLElement>("[role=menu]");
  const items = within(menu as HTMLElement).getAllByRole("menuitem");
  expect(items.map((i) => i.textContent)).toEqual(["卡牌试玩（默认）", "学习版"]);
  fireEvent.click(items[1] as HTMLElement);
  const title = await screen.findByText("试玩：fire-21-1（学习版）");
  expect(plays()).toHaveLength(2);
  expect(plays()[1]?.body).toEqual({ item_id: itemId(1), player_id: "card_study", purpose: "PLAY", ttl_hours: 2 });
  const dialog = within(title.closest<HTMLElement>("[role=dialog]") as HTMLElement);
  expect(dialog.getByTitle("试玩器：学习版：fire-21-1")).toBeDefined();
});

test("the open-with menu is reachable by keyboard", async () => {
  twoPlayers();
  renderApp(`/games/card-lab/items?open=%22item%3A${itemId(1)}%22`);
  const detail = await drawer();
  const arrow = await detail.findByRole("button", { name: "打开方式" });
  await waitFor(() => expect(arrow.hasAttribute("disabled")).toBe(false));
  fireEvent.click(arrow);
  // The menu's own keyboard handling: Enter on a focused item chooses it.
  const item = await screen.findByRole("menuitem", { name: "学习版" });
  fireEvent.keyDown(item, { key: "Enter", code: "Enter", keyCode: 13, which: 13 });
  await screen.findByText("试玩：fire-21-1（学习版）");
  expect(plays()[0]?.body.player_id).toBe("card_study");
});

test("when 试玩 is not allowed the whole group is disabled", async () => {
  twoPlayers({
    ...PLAYABLE_ITEM,
    actions: { delete: { allowed: true }, play: { allowed: false, reason_code: "ITEM_DELETED", reason: "件已删除" } },
  });
  renderApp(`/games/card-lab/items?open=%22item%3A${itemId(1)}%22`);
  const detail = await drawer();
  const main = await detail.findByRole("button", { name: /试玩/ });
  const arrow = await detail.findByRole("button", { name: "打开方式" });
  expect(main.hasAttribute("disabled")).toBe(true);
  expect(arrow.hasAttribute("disabled")).toBe(true);
  expect(plays()).toHaveLength(0);
});

test("原件 · 图 draws with the preview player; the PREVIEW share is reused while it lasts", async () => {
  renderApp("/games/card-lab/items");
  fireEvent.click(await screen.findByText("fire-21-1"));
  let detail = await drawer();
  expect(await detail.findByRole("tab", { name: "图", selected: true })).toBeDefined();
  expect(detail.getByRole("tab", { name: "原文" })).toBeDefined();
  const frame = (await detail.findByTitle("预览：fire-21-1")) as HTMLIFrameElement;
  expect(frame.getAttribute("src")).toBe(playShare("PREVIEW", 1, false).play_url);
  expect(previews()).toHaveLength(1);
  expect(previews()[0]?.body).toEqual({ item_id: itemId(1), player_id: "card_preview", purpose: "PREVIEW" });
  expect(detail.getByText("预览绘制中")).toBeDefined();
  post(frame.contentWindow, { protocol: PROTOCOL, type: "PREVIEW_DONE" });
  expect(detail.queryByText("预览绘制中")).toBeNull();

  // Closed and opened again within the 10 minutes: the same share.
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(screen.getByText("fire-21-1"));
  detail = await drawer();
  expect(await detail.findByTitle("预览：fire-21-1")).toBeDefined();
  expect(previews()).toHaveLength(1);
  expect(plays()).toHaveLength(0);
});

test("a PREVIEW share near its end is not reused", async () => {
  // Created 9½ minutes ago: inside its 10 minutes but within the reuse margin.
  previewCreatedAt = () => new Date(Date.now() - 9.5 * 60_000).toISOString();
  renderApp("/games/card-lab/items");
  fireEvent.click(await screen.findByText("fire-21-1"));
  expect(await (await drawer()).findByTitle("预览：fire-21-1")).toBeDefined();
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(screen.getByText("fire-21-1"));
  expect(await (await drawer()).findByTitle("预览：fire-21-1")).toBeDefined();
  await waitFor(() => expect(previews()).toHaveLength(2));
});
