// The note player's adapter: gateway requests and the strict reading of the share, the host messages, the drawing and
// one whole run. Node only (the DOM wiring in player/src/main.ts is checked by building the player and in the browser).
import { existsSync } from "node:fs";
import { isPlayMessage, PLAY_PROTOCOL, type PlayMessage } from "@erp4/sdk/play";
import { describe, expect, test } from "vitest";
import { exampleGame, notePlayer } from "../../module.ts";
import { drawNote, type NoteCanvas, noteSize, RENDER_SCALE } from "../../player/src/draw.ts";
import { PlayerError } from "../../player/src/errors.ts";
import { createGateway, type Fetch, noteShare, tokenFromHash } from "../../player/src/gateway.ts";
import { createHost } from "../../player/src/host.ts";
import { runSession } from "../../player/src/session.ts";

const PAGE = "http://192.168.1.5:5402/players/example/index.html#token=abc.def";

const shareBody = (purpose: string, attributes: Record<string, unknown> = { title: "今天", lines: 3 }) => ({
  share: { id: "s1", player_id: "note_view", purpose, expires_at: "2026-11-29T12:00:00Z" },
  game: { id: "example", title: "示例游戏" },
  product: { id: "note" },
  item: { id: "i1", title: "今天", attributes, content: { media_type: "text/plain", size_bytes: 9 } },
  sources: [],
});

const json = (value: unknown, init?: ResponseInit): Response =>
  new Response(JSON.stringify(value), { headers: { "content-type": "application/json" }, ...init });

function fakeFetch(answer: () => Response | Promise<Response>) {
  const requests: { url: string; authorization: string | undefined }[] = [];
  const fetchFn: Fetch = async (url, init) => {
    requests.push({ url: url.href, authorization: init.headers.Authorization });
    return answer();
  };
  return { requests, fetchFn };
}

function fakeHost() {
  const posted: { message: unknown; target: string }[] = [];
  const host = createHost({ postMessage: (message, target) => posted.push({ message, target }) });
  return { host, posted, messages: () => posted.map((p) => p.message as PlayMessage) };
}

/** Records every call and assignment made on the context. */
function recorder() {
  const calls: { name: string; args: unknown[] }[] = [];
  const target: Record<string, unknown> = {};
  const ctx = new Proxy(target, {
    get:
      (_, name: string) =>
      (...args: unknown[]) =>
        calls.push({ name, args }),
    set: (_, name: string, value) => {
      calls.push({ name: `set ${name}`, args: [value] });
      return true;
    },
  }) as unknown as NoteCanvas;
  return { ctx, calls };
}

describe("declaration", () => {
  test("the note has one player for play and preview, its entry in the player's Vite root", () => {
    expect(exampleGame.players).toEqual([notePlayer]);
    expect(notePlayer).toMatchObject({ id: "note_view", products: ["note"], uses: ["PLAY", "PREVIEW"] });
    expect(existsSync(new URL(`../../player/${notePlayer.entry}`, import.meta.url))).toBe(true);
  });
});

describe("gateway", () => {
  test("the token is read from the URL fragment; a missing one is a coded error", () => {
    expect(tokenFromHash("#token=abc.def")).toBe("abc.def");
    for (const hash of ["", "#", "#token=", "#other=1"])
      expect(() => tokenFromHash(hash)).toThrowError(expect.objectContaining({ code: "PLAYER_TOKEN_MISSING" }));
  });

  test("the address comes from the page's own location, the token goes in a Bearer header only", async () => {
    const { requests, fetchFn } = fakeFetch(() => json(shareBody("PLAY")));
    await createGateway(PAGE, "abc.def", fetchFn).share();
    expect(requests).toEqual([{ url: "http://192.168.1.5:5402/api/play/share", authorization: "Bearer abc.def" }]);
  });

  test("a refusal carries the gateway's problem code and title; a bare status gets its own code", async () => {
    const refused = fakeFetch(() => json({ code: "PLAY_SHARE_NOT_FOUND", title: "分享不存在" }, { status: 404 }));
    await expect(createGateway(PAGE, "t", refused.fetchFn).share()).rejects.toMatchObject({
      code: "PLAY_SHARE_NOT_FOUND",
      message: "分享不存在",
    });
    const bare = fakeFetch(() => new Response("nope", { status: 502 }));
    await expect(createGateway(PAGE, "t", bare.fetchFn).share()).rejects.toMatchObject({
      code: "PLAYER_GATEWAY_502",
    });
  });

  test("an unreachable gateway is a coded error", async () => {
    const down = fakeFetch(() => Promise.reject(new TypeError("Failed to fetch")));
    await expect(createGateway(PAGE, "t", down.fetchFn).share()).rejects.toMatchObject({
      code: "PLAYER_GATEWAY_UNREACHABLE",
    });
  });

  test("the share is read strictly: purpose, title and a positive whole line count", () => {
    expect(noteShare(shareBody("PREVIEW"))).toEqual({ purpose: "PREVIEW", title: "今天", lines: 3 });
    for (const body of [
      null,
      {},
      shareBody("LATER"),
      shareBody("PLAY", { lines: 3 }),
      shareBody("PLAY", { title: "", lines: 3 }),
      shareBody("PLAY", { title: "x", lines: 0 }),
      shareBody("PLAY", { title: "x", lines: 2.5 }),
      shareBody("PLAY", { title: "x", lines: "3" }),
    ])
      expect(() => noteShare(body)).toThrowError(expect.objectContaining({ code: "PLAYER_SHARE_INVALID" }));
  });
});

describe("host", () => {
  test("messages are valid protocol messages posted to any origin; malformed ones never leave", () => {
    const { host, posted } = fakeHost();
    host.send({ type: "SIZE", width: 360, height: 168 });
    host.send({ type: "PREVIEW_DONE" });
    expect(posted.map((p) => p.target)).toEqual(["*", "*"]);
    for (const { message } of posted) expect(isPlayMessage(message)).toBe(true);
    expect(() => host.send({ type: "SIZE", width: 0, height: 1 })).toThrow(/malformed SIZE/);
    expect(posted).toHaveLength(2);
  });

  test("failures become ERROR: a PlayerError keeps its code, anything else is PLAYER_FAILED", () => {
    const { host, messages } = fakeHost();
    host.fail(new PlayerError("PLAYER_SHARE_INVALID", "不对"));
    host.fail(new Error("boom"));
    expect(messages()).toEqual([
      { protocol: PLAY_PROTOCOL, type: "ERROR", code: "PLAYER_SHARE_INVALID", message: "不对" },
      { protocol: PLAY_PROTOCOL, type: "ERROR", code: "PLAYER_FAILED", message: "boom" },
    ]);
  });
});

describe("drawing", () => {
  test("the note is as tall as its lines", () => {
    expect(noteSize(1)).toEqual({ width: 360, height: 120 });
    expect(noteSize(20)).toEqual({ width: 360, height: 576 });
  });

  test("the title and the line count are written, one ruled line per line, at the render scale", () => {
    const { ctx, calls } = recorder();
    drawNote(ctx, { title: "今天", lines: 3 });
    expect(calls[0]).toEqual({ name: "setTransform", args: [RENDER_SCALE, 0, 0, RENDER_SCALE, 0, 0] });
    const texts = calls.filter((c) => c.name === "fillText").map((c) => c.args[0]);
    expect(texts).toEqual(["今天", "共 3 行"]);
    expect(calls.filter((c) => c.name === "lineTo")).toHaveLength(3);
    // A long title is fitted to the paper's width.
    expect(calls.find((c) => c.name === "fillText")?.args[3]).toBe(320);
  });
});

describe("session", () => {
  test("play: draws the note at its size, then SIZE and READY", async () => {
    const { host, messages } = fakeHost();
    const sizes: unknown[] = [];
    const { ctx, calls } = recorder();
    await runSession({
      pageUrl: PAGE,
      host,
      fetch: fakeFetch(() => json(shareBody("PLAY"))).fetchFn,
      canvas: (size) => {
        sizes.push(size);
        return ctx;
      },
    });
    expect(sizes).toEqual([{ width: 360, height: 168 }]);
    expect(calls.some((c) => c.name === "fillText" && c.args[0] === "今天")).toBe(true);
    expect(messages().map((m) => m.type)).toEqual(["SIZE", "READY"]);
    expect(messages()[0]).toMatchObject({ width: 360, height: 168 });
  });

  test("preview: PREVIEW_DONE after the picture is drawn", async () => {
    const { host, messages } = fakeHost();
    await runSession({
      pageUrl: PAGE,
      host,
      fetch: fakeFetch(() => json(shareBody("PREVIEW"))).fetchFn,
      canvas: () => recorder().ctx,
    });
    expect(messages().map((m) => m.type)).toEqual(["SIZE", "READY", "PREVIEW_DONE"]);
  });

  test("a failure is reported as ERROR and nothing else is sent", async () => {
    const { host, messages } = fakeHost();
    await expect(
      runSession({
        pageUrl: "http://127.0.0.1:5401/players/example/index.html",
        host,
        canvas: () => recorder().ctx,
      }),
    ).rejects.toMatchObject({ code: "PLAYER_TOKEN_MISSING" });
    expect(messages()).toEqual([expect.objectContaining({ type: "ERROR", code: "PLAYER_TOKEN_MISSING" })]);
  });
});
