// bead-bus2 画作在装配好的宿主上（PostgreSQL + MinIO，worker 在本进程）：写画面用假供应商 `fake-schema`（按 schema 造实例，
// 角色与搭配是候选的枚举，所以只会选候选），生图用多色主体图 `fake-multi`（免费、确定）。按种子抽签 → 一个写画面子 Job
// `write` → 代码拼提示词 → 每张候选一个可选生图子 Job（共用同一提示词；平台按 validate_content 建件、附报告）；手写画面不
// 调文本模型；凭证据重选不再买图；图片过不了准入（如单色图颜色不足）时根失败 BEAD_BUS2_ARTWORK_NOT_ADMITTED。写画面失败语义
// （B2-0005 §3.7）：子 Job 不可用 → BEAD_BUS2_WRITE_FAILED、不买图，人工重试只重跑写画面后成功；输出校验不过 →
// BEAD_BUS2_WRITE_INVALID、不可重试、不买图。规则本身在游戏的 unit 测；这里只证明链路接通与失败语义。
import { beadBus2Game } from "@erp4/game-bead-bus2/module";
import type { HttpServer } from "@erp4/platform";
import { REPORT_MEDIA_TYPE } from "@erp4/sdk";
import { decodePng, encodePng } from "@erp4/sdk/png";
import { waitUntil } from "@erp4/testkit/jobs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createFakeProvider, type HostOptions } from "../../host/index.ts";
import { HOST, type HostHarness, openHostHarness } from "./host-harness.ts";

const GAME = "bead-bus2";
let harness: HostHarness;
let app: HttpServer;

type Script = NonNullable<NonNullable<HostOptions["texts"]["fake"]>["script"]>;

/** What the next write request gets instead of the fake-schema instance (taken off once used). */
let nextWrite: "UNAVAILABLE" | "NOT_ENGLISH" | null = null;
/** Every write request's user message. */
const writes: { grid: string; characters: unknown[]; pairings: unknown[] }[] = [];

const script: Script = async (request, made) => {
  writes.push(JSON.parse(request.messages.find((m) => m.role === "user")?.content ?? "{}"));
  const outcome = nextWrite;
  nextWrite = null;
  if (outcome === "UNAVAILABLE") return { kind: "UNAVAILABLE", cause: "SERVER", status: 503 };
  const instance = await made();
  if (outcome !== "NOT_ENGLISH" || instance.kind !== "COMPLETED") return instance;
  const picture = JSON.parse(instance.text) as { subject_en: string };
  picture.subject_en = "一只狐狸";
  return { ...instance, text: JSON.stringify(picture) };
};

/** 为真时生图返回整张单色图（任何尺寸都颜色不足）；否则是平台的假供应商。 */
let solidImages = false;
const fakeImages = createFakeProvider();
const images: NonNullable<NonNullable<HostOptions["images"]["providers"]>["FAKE"]> = {
  async generate(request) {
    if (!solidImages) return fakeImages.generate(request);
    const [width, height] = request.size.split("x").map(Number) as [number, number];
    const data = new Uint8Array(width * height * 3).fill(120);
    return {
      kind: "RECEIVED",
      image: encodePng({ width, height, data, channels: 3 }),
      response: new TextEncoder().encode("{}"),
      usage: null,
      cost: { status: "CONFIRMED", micros: {} },
    };
  },
};

beforeAll(async () => {
  harness = await openHostHarness({
    games: [beadBus2Game],
    texts: { fake: { script } },
    images: { providers: { FAKE: images } },
  });
  ({ app } = harness);
});

afterAll(async () => {
  await harness?.close();
});

// biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely; their shapes are the OpenAPI's, asserted here.
type Json = Record<string, any>;

async function call(
  method: "GET" | "POST" | "PUT",
  url: string,
  payload?: unknown,
  headers: Record<string, string> = {},
) {
  const response = await app.inject({
    method,
    url: `/api/games/${GAME}${url}`,
    headers: { ...HOST, ...(method === "GET" ? {} : { "x-client": "CLI" }), ...headers },
    ...(payload === undefined ? {} : { payload: payload as Json }),
  });
  const json = (response.headers["content-type"] ?? "").includes("json");
  return {
    status: response.statusCode,
    headers: response.headers,
    body: (json ? response.json() : {}) as Json,
    raw: response.rawPayload,
  };
}

async function settle(id: string, what: string): Promise<Json> {
  let last: Json = {};
  await waitUntil(
    async () => {
      last = (await call("GET", `/jobs/${id}`)).body;
      return ["SUCCEEDED", "FAILED", "CANCELED"].includes(last.state);
    },
    30_000,
    `${what} settled`,
  );
  return last;
}

async function run(type: string, params: Json): Promise<Json> {
  const accepted = await call("POST", "/jobs", { type, params });
  expect(accepted.status, JSON.stringify(accepted.body)).toBe(202);
  return settle(accepted.body.id as string, type);
}

const query = async <T extends Json>(text: string, values: unknown[] = []) =>
  (await harness.sql.query(text, values)).rows as T[];

const childrenOf = async (rootId: string) =>
  query<{ type: string; call_key: string; state: string; params: Json }>(
    "SELECT type, call_key, state, params FROM jobs.jobs WHERE parent_job_id = $1 ORDER BY call_key",
    [rootId],
  );

const HOUSE = { title: "小房子", subject_en: "a small house with a red roof, yellow walls and a brown door" };

test("the FAKE providers: fake-multi draws; without a text provider art_generate is refused at admission", async () => {
  const current = await call("GET", "/image-settings");
  const saved = await call(
    "PUT",
    "/image-settings",
    { provider: "FAKE", default_model: "fake-multi" },
    { "if-match": current.headers.etag as string },
  );
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  // Its call closure reaches texts.generate, so even a hand-written picture needs the setting.
  for (const params of [
    { size: "s17x18", ...HOUSE },
    { size: "s17x18", seed: 1 },
  ]) {
    const refused = await call("POST", "/jobs", { type: "bead_bus2.art_generate", params });
    expect(refused.status).toBe(422);
    expect(refused.body).toMatchObject({ code: "TEXT_PROVIDER_NOT_SET" });
  }
});

test("the FAKE text provider: fake-schema writes the picture", async () => {
  const text = await call("GET", "/text-settings");
  const savedText = await call(
    "PUT",
    "/text-settings",
    { provider: "FAKE", default_model: "fake-schema" },
    { "if-match": text.headers.etag as string },
  );
  expect(savedText.status, JSON.stringify(savedText.body)).toBe(200);
});

describe("drawn picture → artwork", () => {
  let root: Json;

  test.each([
    [2, ["candidate_1", "candidate_2"]],
    [1, ["candidate_1"]],
  ])(
    "candidates %s: one write child picks a drawn pair, then one image child per candidate, an admitted 17×18 artwork",
    async (candidates, keys) => {
      const asked = writes.length;
      const done = await run("bead_bus2.art_generate", {
        size: "s17x18",
        character_pools: ["fantasy"],
        seed: 3,
        colors: 4,
        candidates,
        readability: false,
      });
      expect(done.state, JSON.stringify(done.failure)).toBe("SUCCEEDED");
      if (candidates === 2) root = done;
      const children = await childrenOf(done.id);
      expect(children.map((c) => [c.type, c.call_key, c.state])).toEqual([
        ...keys.map((key) => ["images.generate", key, "SUCCEEDED"]),
        ["texts.generate", "write", "SUCCEEDED"],
      ]);
      // The write asks with reasoning effort low and no sampling knobs, offering the drawn candidates to choose from.
      const write = children.find((c) => c.call_key === "write");
      expect(write?.params.reasoning_effort).toBe("low");
      expect(write?.params).not.toHaveProperty("temperature");
      expect(write?.params).not.toHaveProperty("top_p");
      expect(writes).toHaveLength(asked + 1);
      const user = writes[asked];
      expect(user?.grid).toBe("17x18");
      expect(user?.characters.length).toBeGreaterThan(1);
      // 每张原图用一种提示词策略，提示词各不相同（R65）；17×18 默认透明留空：每张都按透明背景买（R60）。
      const prompts = await query<{ prompt: string; background: string }>(
        "SELECT DISTINCT params->>'prompt' AS prompt, params->>'background' AS background FROM jobs.jobs WHERE parent_job_id = $1 AND type = 'images.generate'",
        [done.id],
      );
      expect(prompts).toHaveLength(candidates);
      expect(prompts.every((p) => p.background === "transparent")).toBe(true);
      const id = done.result.items[0].item_id as string;
      const item = (await call("GET", `/items/${id}`)).body;
      expect(item).toMatchObject({
        product_id: "artwork",
        attributes: {
          size: "s17x18",
          transparent: true,
          source_kind: "generated",
          character_pool: "fantasy",
          character: expect.any(String),
          pairing: expect.any(String),
          subject_en: expect.any(String),
          prompt_version: expect.any(Number),
          // The models the platform children actually called (the game's text and image settings).
          text_model: "fake-schema",
          image_model: "fake-multi",
        },
      });
      expect(["bold", "shaded"]).toContain(item.attributes.prompt_strategy);
      expect(item.attributes.colors).toBeGreaterThanOrEqual(2);
      expect(item.attributes.colors).toBeLessThanOrEqual(4);
      // The stored content is the palette PNG the attributes describe (the platform ran validate_content on it).
      const png = decodePng(new Uint8Array((await call("GET", `/items/${id}/content`)).raw));
      expect([png.width, png.height]).toEqual([17, 18]);
      let beads = 0;
      for (let at = 3; at < png.data.length; at += 4) {
        expect([0, 255]).toContain(png.data[at]);
        if (png.data[at] === 255) beads += 1;
      }
      expect(beads).toBe(item.attributes.beads);
      const report = await call("GET", `/items/${id}/report`);
      expect(report.headers["content-type"]).toContain(REPORT_MEDIA_TYPE);
      const blocks = JSON.parse(report.raw.toString("utf8")).blocks as Json[];
      // 章节随管线增减（只在游戏的 unit 测）；这里只证明报告接通：结论在前，抽签、生图与评审各有一节。
      const sections = blocks.filter((b) => b.kind === "SECTION").map((b) => b.title as string);
      expect(sections[0]).toBe("结论");
      expect(sections).toEqual(expect.arrayContaining(["① 抽签", "④ 生图与取景"]));
      expect(sections.at(-1)).toMatch(/评审 · 可读性$/);
      expect(blocks.find((b) => b.title === "① 抽签")?.summary).toMatch(/^种子 3；选中 /);
      expect(blocks.find((b) => b.title === "④ 生图与取景")?.summary).toMatch(
        new RegExp(`^${keys.length} 张，fake-multi；`),
      );
    },
  );

  test("picking again from the bought evidence buys nothing", async () => {
    const evidence = await query<{ id: string }>(
      "SELECT id FROM images.evidence WHERE root_job_id = $1 ORDER BY created_at, id",
      [root.id],
    );
    expect(evidence).toHaveLength(2);
    const calls = await query<{ n: number }>("SELECT count(*)::int AS n FROM images.calls");
    const picked = await run("bead_bus2.art_select", {
      title: "重选",
      evidence: evidence.map((e) => e.id),
      size: "s17x18",
    });
    expect(picked.state, JSON.stringify(picked.failure)).toBe("SUCCEEDED");
    expect(picked.cost).toBeNull();
    expect(await query<{ n: number }>("SELECT count(*)::int AS n FROM images.calls")).toEqual(calls);
    const item = (await call("GET", `/items/${picked.result.items[0].item_id}`)).body;
    expect(item.attributes).toMatchObject({ title: "重选", size: "s17x18" });
    // The report records every original as an image: both pieces of evidence are pinned by the item (ADR-0018 §4).
    const pins = await query<{ evidence_id: string }>(
      "SELECT evidence_id FROM images.evidence_pins WHERE item_id = $1 ORDER BY evidence_id",
      [item.id],
    );
    expect(pins.map((p) => p.evidence_id)).toEqual(evidence.map((e) => e.id).sort());
    for (const name of ["prompt_version", "text_model", "image_model", "subject_en", "character"])
      expect(item.attributes).not.toHaveProperty(name);
  });
});

describe("hand-written picture → artwork", () => {
  test("no text child: the given title and English description go straight into the prompt", async () => {
    const asked = writes.length;
    const done = await run("bead_bus2.art_generate", { size: "s17x18", ...HOUSE, candidates: 1, readability: false });
    expect(done.state, JSON.stringify(done.failure)).toBe("SUCCEEDED");
    expect(writes).toHaveLength(asked);
    expect((await childrenOf(done.id)).map((c) => c.type)).toEqual(["images.generate"]);
    const [prompt] = await query<{ prompt: string }>(
      "SELECT params->>'prompt' AS prompt FROM jobs.jobs WHERE parent_job_id = $1 AND type = 'images.generate'",
      [done.id],
    );
    expect(prompt?.prompt).toContain(HOUSE.subject_en);
    const item = (await call("GET", `/items/${done.result.items[0].item_id}`)).body;
    expect(item.attributes).toMatchObject({
      title: HOUSE.title,
      subject_en: HOUSE.subject_en,
      image_model: "fake-multi",
    });
    expect(item.attributes).not.toHaveProperty("text_model");
    expect(item.attributes).not.toHaveProperty("character");
  });

  test("with readability on, the chosen candidate is matched by images.match and the artwork records it", async () => {
    const done = await run("bead_bus2.art_generate", { size: "s17x18", ...HOUSE, candidates: 1, readability: true });
    expect(done.state, JSON.stringify(done.failure)).toBe("SUCCEEDED");
    const matches = await query<{ call_key: string; state: string; model: string }>(
      "SELECT call_key, state, result->>'model' AS model FROM jobs.jobs WHERE parent_job_id = $1 AND type = 'images.match'",
      [done.id],
    );
    expect(matches).toEqual([{ call_key: "readability_1", state: "SUCCEEDED", model: "fake-match" }]);
    const item = (await call("GET", `/items/${done.result.items[0].item_id}`)).body;
    expect(["READABLE", "DOUBTFUL"]).toContain(item.attributes.readable);
  });
});

test("an image failing admission fails the root, not retryable, saying which image failed which condition", async () => {
  // 整张单色图：取景与切格都能过，准入的颜色数不足。
  solidImages = true;
  try {
    const done = await run("bead_bus2.art_generate", { size: "s24x28", ...HOUSE, candidates: 1 });
    expect(done.state).toBe("FAILED");
    expect(done.failure).toMatchObject({
      code: "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
      title: "画作不合格",
      retryable: false,
    });
    expect(done.failure.detail).toMatch(/^原图 1（[0-9a-f-]+）：[\s\S]*颜色不足/);
  } finally {
    solidImages = false;
  }
});

describe("writing the picture fails (B2-0005 §3.7)", () => {
  const generate = () => run("bead_bus2.art_generate", { size: "s17x18", seed: 11, candidates: 1, readability: false });

  test("an output failing the checks: BEAD_BUS2_WRITE_INVALID, not retryable, and no image was asked for", async () => {
    nextWrite = "NOT_ENGLISH";
    const done = await generate();
    expect(done.state).toBe("FAILED");
    expect(done.failure).toMatchObject({ code: "BEAD_BUS2_WRITE_INVALID", retryable: false });
    expect(done.failure.detail).toContain("英文描述只能用英文字符");
    expect((await childrenOf(done.id)).map((c) => c.type)).toEqual(["texts.generate"]);
  });

  test("an unavailable write fails the root before buying; a manual retry writes again and buys", async () => {
    nextWrite = "UNAVAILABLE";
    const failed = await generate();
    expect(failed.state).toBe("FAILED");
    expect(failed.failure).toMatchObject({
      code: "BEAD_BUS2_WRITE_FAILED",
      detail: "write TEXT_PROVIDER_UNAVAILABLE",
      retryable: true,
    });
    expect((await childrenOf(failed.id)).map((c) => c.type)).toEqual(["texts.generate"]);
    const asked = writes.length;
    const retried = await call("POST", `/jobs/${failed.id}:retry`, {});
    expect(retried.status, JSON.stringify(retried.body)).toBeLessThan(300);
    const last = await settle(failed.id as string, "retried art_generate");
    expect(last.state, JSON.stringify(last.failure)).toBe("SUCCEEDED");
    expect(writes).toHaveLength(asked + 1);
    expect((await childrenOf(failed.id)).map((c) => [c.call_key, c.state])).toEqual([
      ["candidate_1", "SUCCEEDED"],
      ["write", "SUCCEEDED"],
    ]);
  });
});
