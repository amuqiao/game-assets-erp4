// bead-bus2 主题 → 画作在装配好的宿主上（PostgreSQL + MinIO，worker 在本进程；B2-0011 §4 harness）：假供应商的多色主体图
// `fake-multi`（免费、确定）。登记主题 → 三档各一行生成画作（两个可选生图子 Job、平台按 validate_content 建件、附报告）
// → 凭证据重选另一行（不再买图）→ 对行不合格时根失败 BEAD_BUS2_ARTWORK_NOT_ADMITTED、detail 写明差在哪条。规则本身
// 在游戏的 unit 测；这里只证明链路接通与失败语义。
import { beadBus2Game } from "@erp4/game-bead-bus2/module";
import type { HttpServer } from "@erp4/platform";
import { REPORT_MEDIA_TYPE } from "@erp4/sdk";
import { decodePng } from "@erp4/sdk/png";
import { waitUntil } from "@erp4/testkit/jobs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { HOST, type HostHarness, openHostHarness } from "./host-harness.ts";

const GAME = "bead-bus2";
let harness: HostHarness;
let app: HttpServer;

beforeAll(async () => {
  harness = await openHostHarness({ games: [beadBus2Game] });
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
  const recorded = await run("bead_bus2.theme_record", { title, subject_en: subjectEn });
  expect(recorded.state, JSON.stringify(recorded.failure)).toBe("SUCCEEDED");
  return recorded.result.items[0].item_id as string;
}

test("the FAKE provider with fake-multi as the game's model", async () => {
  const current = await call("GET", "/image-settings");
  const saved = await call(
    "PUT",
    "/image-settings",
    { provider: "FAKE", default_model: "fake-multi" },
    { "if-match": current.headers.etag as string },
  );
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
});

describe("theme → artwork", () => {
  let theme: string;
  let casualRoot: Json;

  test("a theme is recorded for free", async () => {
    theme = await themeOf("小房子", "a small house with a red roof, yellow walls and a brown door");
    const [item] = (await call("POST", "/items:search", { id: [theme], page_size: 10 })).body.items as Json[];
    expect(item).toMatchObject({ product_id: "theme", attributes: { title: "小房子" } });
  });

  test.each([
    ["p1", "intro", 3],
    ["p4", "casual", 4],
    ["c3", "challenge", 5],
  ])("row %s (%s): two image children, an admitted palette artwork with its report", async (row, tier, minColors) => {
    const done = await run("bead_bus2.art_generate", { theme, row_key: row });
    expect(done.state, JSON.stringify(done.failure)).toBe("SUCCEEDED");
    if (row === "p4") casualRoot = done;
    const children = await query<{ type: string; call_key: string; state: string }>(
      "SELECT type, call_key, state FROM jobs.jobs WHERE parent_job_id = $1 ORDER BY call_key",
      [done.id],
    );
    expect(children).toEqual([
      { type: "images.generate", call_key: "candidate_1", state: "SUCCEEDED" },
      { type: "images.generate", call_key: "candidate_2", state: "SUCCEEDED" },
    ]);
    const id = done.result.items[0].item_id as string;
    const item = (await call("GET", `/items/${id}`)).body;
    expect(item).toMatchObject({ product_id: "artwork", attributes: { title: "小房子", row_key: row, tier } });
    expect(item.attributes.colors).toBeGreaterThanOrEqual(minColors);
    // The stored content is the palette PNG the attributes describe (the platform ran validate_content on it).
    const png = decodePng(new Uint8Array((await call("GET", `/items/${id}/content`)).raw));
    expect([png.width, png.height]).toEqual([item.attributes.width, item.attributes.height]);
    let beads = 0;
    for (let at = 3; at < png.data.length; at += 4) {
      expect([0, 255]).toContain(png.data[at]);
      if (png.data[at] === 255) beads += 1;
    }
    expect(beads).toBe(item.attributes.beads);
    const report = await call("GET", `/items/${id}/report`);
    expect(report.headers["content-type"]).toContain(REPORT_MEDIA_TYPE);
    const blocks = JSON.parse(report.raw.toString("utf8")).blocks as Json[];
    expect(blocks.filter((b) => b.kind === "SECTION").map((b) => b.title)).toEqual(["候选 1", "候选 2"]);
  });

  test("picking again from the bought evidence for another row buys nothing", async () => {
    const evidence = await query<{ id: string }>(
      "SELECT id FROM images.evidence WHERE root_job_id = $1 ORDER BY created_at, id",
      [casualRoot.id],
    );
    expect(evidence).toHaveLength(2);
    const calls = await query<{ n: number }>("SELECT count(*)::int AS n FROM images.calls");
    const picked = await run("bead_bus2.art_select", { theme, evidence: evidence.map((e) => e.id), row_key: "p5" });
    expect(picked.state, JSON.stringify(picked.failure)).toBe("SUCCEEDED");
    expect(picked.cost).toBeNull();
    expect(await query<{ n: number }>("SELECT count(*)::int AS n FROM images.calls")).toEqual(calls);
    const item = (await call("GET", `/items/${picked.result.items[0].item_id}`)).body;
    expect(item.attributes).toMatchObject({ row_key: "p5", tier: "casual" });
  });
});

test("an image that does not fit the row fails the root, not retryable, saying which condition failed", async () => {
  // fake-multi draws this theme's 6 sectors into colors that merge below p8's 5–6.
  const theme = await themeOf("甜甜圈", "a donut with pink icing and colorful sprinkles, hole in the middle");
  const done = await run("bead_bus2.art_generate", { theme, row_key: "p8" });
  expect(done.state).toBe("FAILED");
  expect(done.failure).toMatchObject({
    code: "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
    title: "画作对这一曲线行不合格",
    retryable: false,
  });
  expect(done.failure.detail).toMatch(/^候选 1（[0-9a-f-]+）：颜色数：要求 5–6，实际 \d（颜色太少）\n候选 2/);
});
