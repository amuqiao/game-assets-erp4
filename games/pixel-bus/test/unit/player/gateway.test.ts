// @vitest-environment jsdom
// 经试玩网关取数，并变成试玩器要画的东西（关卡原件经与入库同一个读取器读取）。
import { describe, expect, test } from "vitest";
import { loadArtwork } from "../../../player/src/artwork-load.ts";
import { PlayerError } from "../../../player/src/errors.ts";
import { createGateway, type Fetch, type PlayShareContext, tokenFromHash } from "../../../player/src/gateway.ts";
import { loadLevel } from "../../../player/src/load.ts";
import { showcase } from "./support/levels.ts";

const PAGE = "http://192.168.1.5:5402/players/pixel-bus/level.html#token=abc";

const shareOf = (product: string): PlayShareContext =>
  ({
    share: { id: "s1", player_id: "level_play", purpose: "PLAY", expires_at: "2026-11-30T12:00:00Z" },
    game: { id: "pixel-bus", title: "Pixel Bus" },
    product: { id: product },
    item: { id: "i1", title: "测试件", attributes: {}, content: { media_type: "application/json", size_bytes: 1 } },
    sources: [],
  }) as unknown as PlayShareContext;

const json = (value: unknown, init?: ResponseInit): Response =>
  new Response(JSON.stringify(value), { headers: { "content-type": "application/json" }, ...init });

/** 假网关：记下请求，按路径应答。 */
function fake(answer: (url: URL) => Response | Promise<Response>) {
  const requests: { url: string; authorization: string | undefined }[] = [];
  const fetchFn: Fetch = async (url, init) => {
    requests.push({ url: url.href, authorization: init.headers.Authorization });
    return answer(url);
  };
  return { requests, gateway: createGateway(PAGE, "abc", fetchFn) };
}

describe("token", () => {
  test("is read from the URL fragment", () => {
    expect(tokenFromHash("#token=abc.def")).toBe("abc.def");
    expect(tokenFromHash("token=x&other=1")).toBe("x");
  });

  test("a missing or empty token is a coded error", () => {
    for (const hash of ["", "#", "#token=", "#other=1"])
      expect(() => tokenFromHash(hash)).toThrowError(expect.objectContaining({ code: "PLAYER_TOKEN_MISSING" }));
  });
});

describe("gateway requests", () => {
  test("the address comes from the page's own location, the token goes in a Bearer header", async () => {
    const { gateway, requests } = fake((url) =>
      url.pathname === "/api/play/share" ? json(shareOf("level")) : new Response("x"),
    );
    await gateway.share();
    await gateway.content();
    expect(requests).toEqual([
      { url: "http://192.168.1.5:5402/api/play/share", authorization: "Bearer abc" },
      { url: "http://192.168.1.5:5402/api/play/content", authorization: "Bearer abc" },
    ]);
    expect(requests.every((r) => !r.url.includes("abc"))).toBe(true);
  });

  test("a refusal carries the gateway's problem code", async () => {
    const { gateway } = fake(() => json({ code: "PLAY_SHARE_NOT_FOUND", title: "分享不存在" }, { status: 404 }));
    await expect(gateway.share()).rejects.toMatchObject({ code: "PLAY_SHARE_NOT_FOUND", message: "分享不存在" });
  });

  test("a refusal with no problem body is coded by its status", async () => {
    const { gateway } = fake(() => new Response("<html>", { status: 502 }));
    await expect(gateway.content()).rejects.toMatchObject({ code: "PLAYER_GATEWAY_502" });
  });

  test("an unreachable gateway is a coded error", async () => {
    const gateway = createGateway(PAGE, "abc", () => Promise.reject(new TypeError("Failed to fetch")));
    await expect(gateway.share()).rejects.toMatchObject({ code: "PLAYER_GATEWAY_UNREACHABLE" });
  });
});

describe("loading", () => {
  const { text, level } = showcase();
  const levelGateway = (body: string, product = "level") =>
    fake((url) => (url.pathname === "/api/play/share" ? json(shareOf(product)) : new Response(body))).gateway;

  test("a level loads through the shared reader (witness replayed)", async () => {
    expect(await loadLevel(levelGateway(text))).toEqual(level);
  });

  test("another product's item is refused", async () => {
    await expect(loadLevel(levelGateway(text, "artwork"))).rejects.toMatchObject({ code: "PLAYER_WRONG_PRODUCT" });
  });

  test("an unreadable level is PLAYER_LEVEL_INVALID with the first problem and the total count", async () => {
    await expect(loadLevel(levelGateway("not json"))).rejects.toMatchObject({
      code: "PLAYER_LEVEL_INVALID",
      message: "关卡内容无效：内容不是有效的 JSON（共 1 条问题）",
    });
    const value = JSON.parse(text);
    const broken = JSON.stringify({ ...value, extra: 1, wait_capacity: 9 });
    await expect(loadLevel(levelGateway(broken))).rejects.toMatchObject({
      code: "PLAYER_LEVEL_INVALID",
      message: expect.stringMatching(/^关卡内容无效：.+（共 2 条问题）$/),
    });
    const losing = JSON.stringify({ ...value, witness: value.witness.map(() => 0) });
    await expect(loadLevel(levelGateway(losing))).rejects.toThrow(/见证/);
  });

  test("an artwork loads as a PNG blob with its title; any other type is refused", async () => {
    const png = fake((url) =>
      url.pathname === "/api/play/share"
        ? json(shareOf("artwork"))
        : new Response("x", { headers: { "content-type": "image/png" } }),
    ).gateway;
    const loaded = await loadArtwork(png);
    expect(loaded.title).toBe("测试件");
    expect(loaded.blob.type).toBe("image/png");
    const other = fake((url) =>
      url.pathname === "/api/play/share"
        ? json(shareOf("artwork"))
        : new Response("x", { headers: { "content-type": "text/plain" } }),
    ).gateway;
    await expect(loadArtwork(other)).rejects.toBeInstanceOf(PlayerError);
    await expect(loadArtwork(other)).rejects.toMatchObject({ code: "PLAYER_ARTWORK_INVALID" });
  });
});
