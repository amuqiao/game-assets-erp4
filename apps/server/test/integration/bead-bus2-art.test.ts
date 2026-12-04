// bead-bus2 主题 → 画作在装配好的宿主上（PostgreSQL + MinIO，worker 在本进程）：扩写用假供应商 `fake-schema`（按计划
// schema 造的实例能过 V1–V7），生图用多色主体图 `fake-multi`（免费、确定）。登记主题 → 17×18 生成画作（扩写子 Job
// `expand_1` → 每张候选一个可选生图子 Job，共用拼好的提示词；平台按 validate_content 建件、附报告，属性含画作特征与提示词
// 策略）→ 凭证据重选（不再买图）→ 铺满尺寸收到白底单主体图时根失败 BEAD_BUS2_ARTWORK_NOT_ADMITTED。扩写编排（B2-0005 §3.2
// §9）：第一轮不合格 → `expand_2` 带修正原因 → 成功；两轮都不合格 → BEAD_BUS2_PROMPT_INVALID 且没有提交生图；扩写不可用
// → BEAD_BUS2_PROMPT_EXPAND_FAILED、不买图，人工重试只重新扩写后成功。规则本身在游戏的 unit 测；这里只证明链路接通与失败
// 语义。
import { beadBus2Game } from "@erp4/game-bead-bus2/module";
import type { HttpServer } from "@erp4/platform";
import { REPORT_MEDIA_TYPE } from "@erp4/sdk";
import { decodePng } from "@erp4/sdk/png";
import { waitUntil } from "@erp4/testkit/jobs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { HostOptions } from "../../host/index.ts";
import { HOST, type HostHarness, openHostHarness } from "./host-harness.ts";

const GAME = "bead-bus2";
let harness: HostHarness;
let app: HttpServer;

type Script = NonNullable<NonNullable<HostOptions["texts"]["fake"]>["script"]>;
type Outcome = Awaited<ReturnType<Script>>;

/** Every expansion request, by the theme title in its user message, and whether it carried repair reasons. */
const expansions: { title: string; repair: boolean }[] = [];
/** Themes whose next expansion is unavailable (taken off once used). */
const unavailableOnce = new Set<string>();

/** Breaks V5: the scene prompt names a banned word. */
function brokenPlan(made: Outcome): Outcome {
  if (made.kind !== "COMPLETED") return made;
  const plan = JSON.parse(made.text) as { scene_prompt: string };
  plan.scene_prompt = "";
  return { ...made, text: JSON.stringify(plan) };
}

/** 写主题的回答：每条一个中文名与中英文描述。 */
function themesOf(made: Outcome, entries: { word: string }[]): Outcome {
  if (made.kind !== "COMPLETED") return made;
  const themes = entries.map((e, i) => ({
    title: `主题${i + 1}`,
    subject_zh: `第${i + 1}幅画`,
    subject_en: `a picture of ${e.word}`,
  }));
  return { ...made, text: JSON.stringify({ themes }) };
}

/** fake-schema, except for themes titled 「修一次」 (bad until repaired) and 「总不合格」 (always bad). */
const script: Script = async (request, made) => {
  // 构思（TEXT）照常给；只有扩写（JSON）计数并按主题造坏。
  if (request.output.kind === "TEXT") return made();
  const user = JSON.parse(request.messages.find((m) => m.role === "user")?.content ?? "{}");
  // 写主题：fake-schema 造的 `title-<hex>` 夹英文字母、过不了中文名校验，这里按条造中文名。
  if (request.output.name === "bead_themes") return themesOf(made(), user.entries);
  const title = String(user.theme?.title);
  expansions.push({ title, repair: Array.isArray(user.repair) });
  if (unavailableOnce.delete(title)) return { kind: "UNAVAILABLE", cause: "SERVER", status: 503 };
  if (title === "总不合格" || (title === "修一次" && !Array.isArray(user.repair))) return brokenPlan(made());
  return made();
};

beforeAll(async () => {
  harness = await openHostHarness({ games: [beadBus2Game], texts: { fake: { script } } });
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

async function run(type: string, params: Json): Promise<Json> {
  const accepted = await call("POST", "/jobs", { type, params });
  expect(accepted.status, JSON.stringify(accepted.body)).toBe(202);
  let last: Json = {};
  await waitUntil(
    async () => {
      last = (await call("GET", `/jobs/${accepted.body.id}`)).body;
      return ["SUCCEEDED", "FAILED", "CANCELED"].includes(last.state);
    },
    30_000,
    `${type} settled`,
  );
  return last;
}

const query = async <T extends Json>(text: string, values: unknown[] = []) =>
  (await harness.sql.query(text, values)).rows as T[];

async function themeOf(title: string, subjectEn: string): Promise<string> {
  const recorded = await run("bead_bus2.theme_record", {
    title,
    subject_zh: title,
    subject_en: subjectEn,
    kind: "object",
    category: "item",
  });
  expect(recorded.state, JSON.stringify(recorded.failure)).toBe("SUCCEEDED");
  return recorded.result.items[0].item_id as string;
}

test("the FAKE providers: fake-multi draws; without a text provider art_generate is refused at admission", async () => {
  const current = await call("GET", "/image-settings");
  const saved = await call(
    "PUT",
    "/image-settings",
    { provider: "FAKE", default_model: "fake-multi" },
    { "if-match": current.headers.etag as string },
  );
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  // Its call closure reaches texts.generate: every strategy needs the setting (B2-0005 §3.2).
  const theme = await themeOf("未设置", "a red apple");
  for (const prompt_strategy of ["llm_art_director", "llm_layered_contrast"]) {
    const refused = await call("POST", "/jobs", {
      type: "bead_bus2.art_generate",
      params: { theme, size: "s17x18", prompt_strategy },
    });
    expect(refused.status).toBe(422);
    expect(refused.body).toMatchObject({ code: "TEXT_PROVIDER_NOT_SET" });
  }
});

test("the FAKE text provider: fake-schema expands", async () => {
  const text = await call("GET", "/text-settings");
  const savedText = await call(
    "PUT",
    "/text-settings",
    { provider: "FAKE", default_model: "fake-schema" },
    { "if-match": text.headers.etag as string },
  );
  expect(savedText.status, JSON.stringify(savedText.body)).toBe(200);
});

test("themes_generate: one theme per drawn word, in one text child", async () => {
  const done = await run("bead_bus2.themes_generate", { categories: ["toy"], count: 3, seed: 3 });
  expect(done.state, JSON.stringify(done.failure)).toBe("SUCCEEDED");
  const ids = (done.result.items as Json[]).map((i) => i.item_id as string);
  expect(ids).toHaveLength(3);
  const items = (await call("POST", "/items:search", { id: ids, page_size: 10 })).body.items as Json[];
  for (const item of items)
    expect(item).toMatchObject({
      product_id: "theme",
      attributes: { category: "toy", text_model: "fake-schema", inspiration: expect.any(String) },
    });
  expect(new Set(items.map((i) => (i.attributes as Json).inspiration)).size).toBe(3);
  const children = await query<{ type: string; call_key: string }>(
    "SELECT type, call_key FROM jobs.jobs WHERE parent_job_id = $1 ORDER BY call_key",
    [done.id],
  );
  expect(children).toEqual([{ type: "texts.generate", call_key: "write" }]);
});

describe("theme → artwork", () => {
  let theme: string;
  let defaultRoot: Json;

  test("a theme is recorded for free", async () => {
    theme = await themeOf("小房子", "a small house with a red roof, yellow walls and a brown door");
    const [item] = (await call("POST", "/items:search", { id: [theme], page_size: 10 })).body.items as Json[];
    expect(item).toMatchObject({ product_id: "theme", attributes: { title: "小房子" } });
  });

  test.each([
    [2, ["candidate_1", "candidate_2"]],
    [1, ["candidate_1"]],
  ])(
    "candidates %s: the default strategy briefs and expands once, then one image child per candidate, an admitted 17×18 artwork",
    async (candidates, keys) => {
      const done = await run("bead_bus2.art_generate", { theme, size: "s17x18", candidates, readability: false });
      expect(done.state, JSON.stringify(done.failure)).toBe("SUCCEEDED");
      if (candidates === 2) defaultRoot = done;
      const children = await query<{ type: string; call_key: string; state: string }>(
        "SELECT type, call_key, state FROM jobs.jobs WHERE parent_job_id = $1 ORDER BY call_key",
        [done.id],
      );
      expect(children).toEqual([
        { type: "texts.generate", call_key: "brief", state: "SUCCEEDED" },
        ...keys.map((key) => ({ type: "images.generate", call_key: key, state: "SUCCEEDED" })),
        { type: "texts.generate", call_key: "expand_1", state: "SUCCEEDED" },
      ]);
      // Every candidate was bought with the one assembled prompt.
      const prompts = await query<{ prompt: string }>(
        "SELECT DISTINCT params->>'prompt' AS prompt FROM jobs.jobs WHERE parent_job_id = $1 AND type = 'images.generate'",
        [done.id],
      );
      expect(prompts).toHaveLength(1);
      expect(prompts[0]?.prompt).toMatch(/^Pixel-art style flat icon[\s\S]*Use exactly 4 distinct colors/);
      const id = done.result.items[0].item_id as string;
      const item = (await call("GET", `/items/${id}`)).body;
      expect(item).toMatchObject({
        product_id: "artwork",
        attributes: {
          title: "小房子",
          size: "s17x18",
          source_kind: "generated",
          prompt_strategy: "llm_art_director",
          prompt_version: expect.any(Number),
          // The models the platform children actually called (the game's text and image settings).
          text_model: "fake-schema",
          image_model: "fake-multi",
        },
      });
      expect(item.attributes.colors).toBeGreaterThanOrEqual(2);
      expect(item.attributes.colors).toBeLessThanOrEqual(4);
      expect(item.attributes.ceiling_dock).toBeGreaterThanOrEqual(1);
      expect(item.attributes).toHaveProperty("layers");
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
      expect(blocks.filter((b) => b.kind === "SECTION").map((b) => b.title)).toEqual([
        "结论",
        "① 构思",
        "② 扩写",
        "③ 拼提示词",
        "④ 生图与取景",
        "⑤ 切格",
        "⑥ 合并与点缀",
        "⑦ 挑选",
        "⑧ 评审 · 可读性",
      ]);
      expect(blocks.find((b) => b.title === "④ 生图与取景")?.summary).toMatch(
        new RegExp(`^${keys.length} 张，fake-multi；`),
      );
    },
  );

  test("picking again from the bought evidence buys nothing", async () => {
    const evidence = await query<{ id: string }>(
      "SELECT id FROM images.evidence WHERE root_job_id = $1 ORDER BY created_at, id",
      [defaultRoot.id],
    );
    expect(evidence).toHaveLength(2);
    const calls = await query<{ n: number }>("SELECT count(*)::int AS n FROM images.calls");
    const picked = await run("bead_bus2.art_select", { theme, evidence: evidence.map((e) => e.id), size: "s17x18" });
    expect(picked.state, JSON.stringify(picked.failure)).toBe("SUCCEEDED");
    expect(picked.cost).toBeNull();
    expect(await query<{ n: number }>("SELECT count(*)::int AS n FROM images.calls")).toEqual(calls);
    const item = (await call("GET", `/items/${picked.result.items[0].item_id}`)).body;
    expect(item.attributes).toMatchObject({ size: "s17x18", prompt_strategy: "none" });
    expect(item.attributes).not.toHaveProperty("prompt_version");
    expect(item.attributes).not.toHaveProperty("text_model");
    expect(item.attributes).not.toHaveProperty("image_model");
  });

  test("with readability on, each admitted candidate is matched by images.match and the artwork records it", async () => {
    const done = await run("bead_bus2.art_generate", { theme, size: "s17x18", candidates: 1, readability: true });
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

test("an image that does not fit the size fails the root, not retryable, saying which condition failed", async () => {
  // fake-multi draws a single subject on white; a full-bleed scene size refuses it as a cut-out picture.
  const theme = await themeOf("甜甜圈", "a donut with pink icing and colorful sprinkles, hole in the middle");
  const done = await run("bead_bus2.art_generate", {
    theme,
    size: "s24x28",
    candidates: 1,
    prompt_strategy: "llm_layered_contrast",
  });
  expect(done.state).toBe("FAILED");
  expect(done.failure).toMatchObject({
    code: "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
    title: "画作不合格",
    retryable: false,
  });
  expect(done.failure.detail).toMatch(/^候选 1（[0-9a-f-]+）：画成了单主体留白图：四边主导色近白/);
});

describe("prompt expansion (B2-0005 §3.2, §3.7)", () => {
  const childrenOf = async (rootId: string) =>
    query<{ type: string; call_key: string; state: string; params: Json }>(
      "SELECT type, call_key, state, params FROM jobs.jobs WHERE parent_job_id = $1 ORDER BY call_key",
      [rootId],
    );
  const generate = (theme: string) =>
    run("bead_bus2.art_generate", {
      theme,
      size: "s17x18",
      candidates: 1,
      prompt_strategy: "llm_layered_contrast",
      readability: false,
    });

  test("the expansion asks with reasoning effort low and no temperature or top_p", async () => {
    const theme = await themeOf("看请求", "a yellow umbrella");
    const done = await generate(theme);
    expect(done.state, JSON.stringify(done.failure)).toBe("SUCCEEDED");
    const [expansion] = (await childrenOf(done.id)).filter((c) => c.type === "texts.generate");
    expect(expansion?.params.reasoning_effort).toBe("low");
    expect(expansion?.params).not.toHaveProperty("temperature");
    expect(expansion?.params).not.toHaveProperty("top_p");
  });

  test("a first plan that fails the checks is expanded again with the reasons, then bought", async () => {
    const theme = await themeOf("修一次", "a red apple with one green leaf");
    const done = await generate(theme);
    expect(done.state, JSON.stringify(done.failure)).toBe("SUCCEEDED");
    expect((await childrenOf(done.id)).map((c) => [c.call_key, c.type, c.state])).toEqual([
      ["candidate_1", "images.generate", "SUCCEEDED"],
      ["expand_1", "texts.generate", "SUCCEEDED"],
      ["expand_2", "texts.generate", "SUCCEEDED"],
    ]);
    expect(expansions.filter((e) => e.title === "修一次")).toEqual([
      { title: "修一次", repair: false },
      { title: "修一次", repair: true },
    ]);
    const report = await call("GET", `/items/${done.result.items[0].item_id}/report`);
    const section = (JSON.parse(report.raw.toString("utf8")).blocks as Json[]).find((b) => b.title === "② 扩写");
    expect(section?.summary).toMatch(/^2 轮（第 2 轮合格）；/);
    // 各轮用量画成图，只有不合格的轮写出原因。
    const usage = section?.blocks.find((b: Json) => b.kind === "CHART");
    expect(usage?.x.categories).toEqual(["扩写第 1 轮", "扩写第 2 轮"]);
    const rejected = section?.blocks.find((b: Json) => b.kind === "LIST" && b.title === "不合格的轮");
    expect(rejected?.entries).toEqual([expect.stringMatching(/^扩写第 1 轮：V5 /)]);
  });

  test("two plans failing the checks: BEAD_BUS2_PROMPT_INVALID, not retryable, and no image was asked for", async () => {
    const theme = await themeOf("总不合格", "a green cactus in a pot");
    const done = await generate(theme);
    expect(done.state).toBe("FAILED");
    expect(done.failure).toMatchObject({ code: "BEAD_BUS2_PROMPT_INVALID", retryable: false });
    expect(done.failure.detail).toMatch(/^expand_1：V5 [^\n]*\nexpand_2：V5 /);
    expect((await childrenOf(done.id)).map((c) => c.type)).toEqual(["texts.generate", "texts.generate"]);
  });

  test("an unavailable expansion fails the root before buying; a manual retry expands again and buys", async () => {
    const theme = await themeOf("扩写失败", "a hot air balloon");
    unavailableOnce.add("扩写失败");
    const failed = await generate(theme);
    expect(failed.state).toBe("FAILED");
    expect(failed.failure).toMatchObject({
      code: "BEAD_BUS2_PROMPT_EXPAND_FAILED",
      detail: "expand_1 TEXT_PROVIDER_UNAVAILABLE",
      retryable: true,
    });
    expect((await childrenOf(failed.id)).map((c) => c.type)).toEqual(["texts.generate"]);
    const retried = await call("POST", `/jobs/${failed.id}:retry`, {});
    expect(retried.status, JSON.stringify(retried.body)).toBeLessThan(300);
    let last: Json = {};
    await waitUntil(
      async () => {
        last = (await call("GET", `/jobs/${failed.id}`)).body;
        return ["SUCCEEDED", "FAILED"].includes(last.state);
      },
      30_000,
      "retried art_generate settled",
    );
    expect(last.state, JSON.stringify(last.failure)).toBe("SUCCEEDED");
    expect(expansions.filter((e) => e.title === "扩写失败")).toHaveLength(2);
    expect((await childrenOf(failed.id)).map((c) => [c.call_key, c.state])).toEqual([
      ["candidate_1", "SUCCEEDED"],
      ["expand_1", "SUCCEEDED"],
    ]);
  });
});
