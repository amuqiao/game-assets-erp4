// CLI 的「全部能力可用」与新命令（ADR-0038 §3）：api 带请求体与请求头、job wait、image generate、status、用法错误；
// msw 模拟 api。
import spec from "@erp4/api-types/openapi.json" with { type: "json" };
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { COMMANDS, run } from "../../src/main.ts";
import { API, io } from "./io.ts";

interface Seen {
  readonly method: string;
  readonly url: URL;
  readonly headers: Headers;
  readonly body: unknown;
}
const seen: Seen[] = [];

async function record(request: Request): Promise<void> {
  const text = await request.clone().text();
  seen.push({
    method: request.method,
    url: new URL(request.url),
    headers: request.headers,
    body: text === "" ? undefined : JSON.parse(text),
  });
}

const problem = (status: number, code: string, title: string) =>
  HttpResponse.json(
    { type: "about:blank", title, status, code, request_id: "r1" },
    { status, headers: { "Content-Type": "application/problem+json" } },
  );

function job(state: string, extra: Record<string, unknown> = {}) {
  return {
    id: "j1",
    type: "example.notes_write",
    state,
    outputs: { count: 0, first: null },
    failure: null,
    created_at: "2026-12-03T10:00:00Z",
    started_at: "2026-12-03T10:00:02Z",
    finished_at: null,
    ...extra,
  };
}

const server = setupServer(http.get(`${API}/api/openapi.json`, () => HttpResponse.json(spec)));
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  server.resetHandlers();
  seen.length = 0;
});
afterAll(() => server.close());

describe("erp4 api 带请求体", () => {
  test("提交 J3：Idempotency-Key 头与 JSON 请求体，写请求带 X-Client", async () => {
    server.use(
      http.post(`${API}/api/games/:game/jobs`, async ({ request }) => {
        await record(request);
        return HttpResponse.json(job("QUEUED"), { status: 202 });
      }),
    );
    const cli = io();
    const body = JSON.stringify({ type: "example.notes_write", params: { text: "你好" } });
    expect(
      await run(
        [
          "api",
          "submitJob",
          "--param",
          "game_id=example",
          "--param",
          "Idempotency-Key=seed-v1:example:a",
          "--body",
          body,
          "--json",
        ],
        cli.value,
      ),
    ).toBe(0);
    const [request] = seen;
    expect(request?.method).toBe("POST");
    expect(request?.url.pathname).toBe("/api/games/example/jobs");
    expect(request?.headers.get("idempotency-key")).toBe("seed-v1:example:a");
    expect(request?.headers.get("x-client")).toBe("CLI");
    expect(request?.headers.get("content-type")).toBe("application/json");
    expect(request?.body).toEqual({ type: "example.notes_write", params: { text: "你好" } });
    expect(JSON.parse(cli.out.join(""))).toMatchObject({ id: "j1", state: "QUEUED" });
  });

  test("带 If-Match 的写操作：头参数名大小写不敏感，请求体读自 @文件", async () => {
    server.use(
      http.put(`${API}/api/games/:game/image-settings`, async ({ request }) => {
        await record(request);
        return HttpResponse.json({ ok: true });
      }),
    );
    const cli = io({ files: { "settings.json": '{"provider":"FAKE"}' } });
    expect(
      await run(
        [
          "api",
          "putImageSettings",
          "--param",
          "game_id=example",
          "--param",
          'If-Match=W/"3"',
          "--body",
          "@settings.json",
        ],
        cli.value,
      ),
    ).toBe(0);
    const [request] = seen;
    expect(request?.headers.get("if-match")).toBe('W/"3"');
    expect(request?.body).toEqual({ provider: "FAKE" });
  });

  test("merge-patch+json 请求体：Content-Type 取合同声明的媒体类型，- 读标准输入", async () => {
    server.use(
      http.patch(`${API}/api/games/:game/albums/:album`, async ({ request }) => {
        await record(request);
        return HttpResponse.json({ ok: true });
      }),
    );
    const cli = io({ stdin: '{"name":"新名字"}' });
    expect(
      await run(
        [
          "api",
          "renameAlbum",
          "--param",
          "game_id=example",
          "--param",
          "album_id=a1",
          "--param",
          "if-match=1",
          "--body",
          "-",
        ],
        cli.value,
      ),
    ).toBe(0);
    const [request] = seen;
    expect(request?.method).toBe("PATCH");
    expect(request?.headers.get("content-type")).toBe("application/merge-patch+json");
    expect(request?.body).toEqual({ name: "新名字" });
  });

  test.each([
    ["必填体缺失", ["api", "submitJob", "--param", "game_id=g"], "该接口必须带请求体"],
    ["没声明请求体却给了", ["api", "listGames", "--body", "{}"], "该接口没有声明请求体"],
    ["不是合法 JSON", ["api", "submitJob", "--param", "game_id=g", "--body", "{oops"], "--body 不是合法 JSON"],
    [
      "文件读不到",
      ["api", "submitJob", "--param", "game_id=g", "--body", "@nope.json"],
      "读不到请求体文件「nope.json」",
    ],
  ])("用法错误退出 2：%s", async (_name, argv, message) => {
    const cli = io();
    expect(await run(argv, cli.value)).toBe(2);
    expect(cli.err.join("\n")).toContain(message);
    expect(seen).toEqual([]);
  });

  test("标准输入是终端时 --body - 在发任何请求前退出 2", async () => {
    const cli = io({ stdinIsTerminal: true });
    expect(await run(["api", "submitJob", "--param", "game_id=g", "--body", "-"], cli.value)).toBe(2);
    expect(cli.err.join("")).toContain("标准输入是终端");
  });

  test("合同声明了多个请求体媒体类型时退出 2", async () => {
    const multi = structuredClone(spec) as unknown as Record<string, unknown>;
    const post = (
      multi.paths as unknown as Record<string, Record<string, { requestBody: { content: Record<string, unknown> } }>>
    )["/api/games/{game_id}/jobs"]?.post;
    if (post === undefined) throw new Error("submitJob is not in the contract");
    post.requestBody.content["application/x-extra+json"] = {};
    server.use(http.get(`${API}/api/openapi.json`, () => HttpResponse.json(multi)));
    const cli = io();
    expect(await run(["api", "submitJob", "--param", "game_id=g", "--body", "{}"], cli.value)).toBe(2);
    expect(cli.err.join("")).toContain("2 种请求体媒体类型");
  });
});

describe("erp4 api --out", () => {
  test("GET 的响应字节原样写进文件（件原件）；非 GET 退出 2；problem 退出 1", async () => {
    const bytes = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 255);
    server.use(
      http.get(`${API}/api/games/:game/items/:item/content`, ({ params }) =>
        params.item === "i1"
          ? HttpResponse.arrayBuffer(bytes.buffer, { headers: { "Content-Type": "image/png" } })
          : problem(404, "ITEM_NOT_FOUND", "件不存在"),
      ),
    );
    const cli = io();
    const argv = ["api", "getItemContent", "--param", "game_id=g", "--param", "item_id=i1", "--out", "car.png"];
    expect(await run(argv, cli.value)).toBe(0);
    expect(cli.written.get("car.png")).toEqual(bytes);
    const missing = io();
    expect(await run([...argv.slice(0, 5), "item_id=i2", "--out", "x.png"], missing.value)).toBe(1);
    expect(missing.err.join("\n")).toContain("ITEM_NOT_FOUND");
    expect(missing.written.size).toBe(0);
    const write = io();
    expect(await run(["api", "submitJob", "--param", "game_id=g", "--body", "{}", "--out", "x"], write.value)).toBe(2);
  });
});

describe("erp4 job wait", () => {
  function sequence(...states: Record<string, unknown>[]) {
    let at = 0;
    server.use(
      http.get(`${API}/api/games/:game/jobs/:id`, ({ request }) => {
        seen.push({ method: "GET", url: new URL(request.url), headers: request.headers, body: undefined });
        return HttpResponse.json(states[Math.min(at++, states.length - 1)]);
      }),
    );
  }

  test("成功：轮询到 SUCCEEDED，退出 0，人读输出写状态、耗时、产出", async () => {
    sequence(
      job("QUEUED"),
      job("RUNNING"),
      job("SUCCEEDED", {
        finished_at: "2026-12-03T10:00:12Z",
        basis: { output_types: ["note"] },
        outputs: { count: 2, first: { ref_kind: "ITEM", ref_id: "i1" } },
      }),
    );
    const cli = io();
    expect(await run(["job", "wait", "example", "j1"], cli.value)).toBe(0);
    expect(seen).toHaveLength(3);
    expect(seen[0]?.url.pathname).toBe("/api/games/example/jobs/j1");
    expect(cli.clock.now).toBe(2000);
    expect(cli.out.join("\n")).toBe(
      "Job j1（example.notes_write）：SUCCEEDED\n耗时 10.0 秒\n目标产品 note\n产出 2 个（首个 ITEM i1）",
    );
  });

  test("失败：退出 1，失败原因写标准错误，--json 时写 Job", async () => {
    const failed = job("FAILED", {
      finished_at: "2026-12-03T10:00:05Z",
      failure: { code: "NOTES_BAD", title: "笔记不合法", hint: "改参数后重试", retryable: true },
    });
    sequence(failed);
    const cli = io();
    expect(await run(["job", "wait", "example", "j1"], cli.value)).toBe(1);
    expect(cli.out).toEqual([]);
    expect(cli.err.join("\n")).toContain("失败原因：NOTES_BAD 笔记不合法");
    expect(cli.err.join("\n")).toContain("提示：改参数后重试");
    const machine = io();
    expect(await run(["job", "wait", "example", "j1", "--json"], machine.value)).toBe(1);
    expect(JSON.parse(machine.err.join(""))).toMatchObject({ state: "FAILED" });
  });

  test("export waiting describes files while JSON preserves the complete Job", async () => {
    const exported = job("SUCCEEDED", {
      target: { kind: "ALBUM", id: "album-a", action: "export" },
      result: {
        format: "example.client",
        album_revision: 7,
        files: [
          {
            name: "交付册.zip",
            media_type: "application/zip",
            size_bytes: 4096,
            expires_at: "2999-01-01T00:00:00.000Z",
          },
        ],
      },
    });
    sequence(exported);
    const human = io();
    expect(await run(["job", "wait", "example", "j1"], human.value)).toBe(0);
    expect(human.out.join("\n")).toContain("导出 1 个文件\n文件：交付册.zip");
    expect(human.out.join("\n")).not.toContain("产出 0 个");
    const machine = io();
    expect(await run(["job", "wait", "example", "j1", "--json"], machine.value)).toBe(0);
    expect(JSON.parse(machine.out.join(""))).toEqual(exported);
  });

  test("取消同样退出 1", async () => {
    sequence(job("CANCELED", { finished_at: "2026-12-03T10:00:05Z" }));
    expect(await run(["job", "wait", "example", "j1"], io().value)).toBe(1);
  });

  test("超时：用伪造时钟推进，退出 1", async () => {
    sequence(job("RUNNING"));
    const cli = io();
    expect(await run(["job", "wait", "example", "j1", "--timeout", "5"], cli.value)).toBe(1);
    expect(cli.clock.now).toBe(5000);
    expect(cli.err).toEqual(["等待超时（5 秒）：Job j1 仍是 RUNNING"]);
  });

  test("Job 不存在是 problem，退出 1；--timeout 非正数退出 2；缺参数退出 2", async () => {
    server.use(http.get(`${API}/api/games/:game/jobs/:id`, () => problem(404, "JOB_NOT_FOUND", "Job 不存在")));
    const missing = io();
    expect(await run(["job", "wait", "example", "nope"], missing.value)).toBe(1);
    expect(missing.err).toEqual(["错误 404 JOB_NOT_FOUND：Job 不存在"]);
    expect(await run(["job", "wait", "example", "j1", "--timeout", "0"], io().value)).toBe(2);
    expect(await run(["job", "wait", "example"], io().value)).toBe(2);
  });
});

describe("erp4 image generate", () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const evidence = (id: string) => ({
    id,
    job_id: `c-${id}`,
    root_job_id: "j1",
    media_type: "image/png",
    size_bytes: PNG.length,
    created_at: "2026-12-03T10:00:03Z",
    expires_at: "2026-12-10T10:00:03Z",
  });
  /** 提交、等到终态、按根 Job 列证据（接口倒序）、逐张下载。 */
  function serve(final: ReturnType<typeof job>, evidenceIds: string[]) {
    let polls = 0;
    server.use(
      http.post(`${API}/api/games/:game/jobs`, async ({ request }) => {
        await record(request);
        return HttpResponse.json(job("QUEUED", { type: "images.custom" }), { status: 202 });
      }),
      http.get(`${API}/api/games/:game/jobs/:id`, () =>
        HttpResponse.json(polls++ === 0 ? job("RUNNING", { type: "images.custom" }) : final),
      ),
      http.get(`${API}/api/games/:game/image-evidence`, async ({ request }) => {
        await record(request);
        return HttpResponse.json({ items: [...evidenceIds].reverse().map(evidence), next_page_token: null });
      }),
      http.get(`${API}/api/games/:game/image-evidence/:id/content`, () =>
        HttpResponse.arrayBuffer(PNG.buffer, { headers: { "Content-Type": "image/png" } }),
      ),
    );
  }

  test("提交 images.custom（提示词可读自 @文件，只发给了的参数），等到成功，按购买顺序把原图写进 --out", async () => {
    serve(job("SUCCEEDED", { type: "images.custom", finished_at: "2026-12-03T10:00:09Z" }), ["e1", "e2"]);
    const cli = io({ files: { "p.txt": "  a cozy cat  \n" } });
    const argv = ["image", "generate", "example", "--prompt", "@p.txt", "--size", "1024x1536", "--count", "2"];
    expect(await run([...argv, "--out", "out"], cli.value)).toBe(0);
    const [submit, list] = seen;
    expect(submit?.headers.get("idempotency-key")).toMatch(/^[0-9a-f-]{36}$/);
    expect(submit?.body).toEqual({
      type: "images.custom",
      params: { prompt: "a cozy cat", size: "1024x1536", count: 2 },
    });
    expect(list?.url.searchParams.get("root_job_id")).toBe("j1");
    expect([...cli.written.keys()]).toEqual(["out/j1-1.png", "out/j1-2.png"]);
    expect(cli.written.get("out/j1-1.png")).toEqual(PNG);
    expect(cli.out.join("\n")).toContain("原图：out/j1-2.png");
  });

  test("Job 失败时仍下载已买到的图，退出 1，摘要写标准错误", async () => {
    const failed = job("FAILED", {
      type: "images.custom",
      finished_at: "2026-12-03T10:00:09Z",
      failure: { code: "JOB_CHILD_FAILED", title: "子 Job 失败", retryable: true },
    });
    serve(failed, ["e1"]);
    const cli = io();
    expect(
      await run(["image", "generate", "example", "--prompt", "x", "--size", "1024x1024", "--out", "o"], cli.value),
    ).toBe(1);
    expect([...cli.written.keys()]).toEqual(["o/j1-1.png"]);
    expect(cli.err.join("\n")).toContain("失败原因：JOB_CHILD_FAILED");
  });

  test("服务端拒绝参数时不等待，退出 1；缺 --prompt、--size、--out 或 --count 非整数退出 2", async () => {
    server.use(http.post(`${API}/api/games/:game/jobs`, () => problem(422, "VALIDATION_FAILED", "参数不合法")));
    const refused = io();
    expect(
      await run(["image", "generate", "example", "--prompt", "x", "--size", "9x9", "--out", "o"], refused.value),
    ).toBe(1);
    expect(refused.err.join("\n")).toContain("VALIDATION_FAILED");
    expect(refused.written.size).toBe(0);
    expect(await run(["image", "generate", "example", "--size", "1024x1024", "--out", "o"], io().value)).toBe(2);
    expect(await run(["image", "generate", "example", "--prompt", "x", "--out", "o"], io().value)).toBe(2);
    expect(await run(["image", "generate", "example", "--prompt", "x", "--size", "1024x1024"], io().value)).toBe(2);
    const argv = ["image", "generate", "example", "--prompt", "x", "--size", "1024x1024", "--out", "o"];
    expect(await run([...argv, "--count", "1.5"], io().value)).toBe(2);
  });
});

describe("erp4 audio generate", () => {
  const WAV = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3]);
  const evidence = (id: string) => ({
    id,
    job_id: `c-${id}`,
    root_job_id: "j1",
    media_type: "audio/wav",
    size_bytes: WAV.length,
    created_at: "2026-12-13T10:00:03Z",
    expires_at: null,
    pinned: false,
  });
  /** 提交、等到终态、按根 Job 列音频证据（接口倒序）、逐段下载。 */
  function serve(final: ReturnType<typeof job>, evidenceIds: string[]) {
    let polls = 0;
    server.use(
      http.post(`${API}/api/games/:game/jobs`, async ({ request }) => {
        await record(request);
        return HttpResponse.json(job("QUEUED", { type: "audio.custom" }), { status: 202 });
      }),
      http.get(`${API}/api/games/:game/jobs/:id`, () =>
        HttpResponse.json(polls++ === 0 ? job("RUNNING", { type: "audio.custom" }) : final),
      ),
      http.get(`${API}/api/games/:game/audio-evidence`, async ({ request }) => {
        await record(request);
        return HttpResponse.json({
          items: [...evidenceIds].reverse().map(evidence),
          total: evidenceIds.length,
          page: 1,
          page_size: 50,
        });
      }),
      http.get(`${API}/api/games/:game/audio-evidence/:id/content`, () =>
        HttpResponse.arrayBuffer(WAV.buffer, { headers: { "Content-Type": "audio/wav" } }),
      ),
    );
  }

  test("提交 audio.custom（只发给了的参数，歌词与段落可读自 @文件），等到成功，按购买顺序把音频写进 --out", async () => {
    serve(job("SUCCEEDED", { type: "audio.custom", finished_at: "2026-12-13T10:00:09Z" }), ["e1", "e2"]);
    const cli = io({
      files: { "l.txt": " [Verse]\nla \n", "s.json": '[{"start_ms":0,"end_ms":1000,"text":"intro"}]' },
    });
    const argv = ["audio", "generate", "example", "--type", "MUSIC", "--prompt", "calm", "--duration", "30000"];
    const more = ["--lyrics", "@l.txt", "--sections", "@s.json", "--instrumental", "--bpm", "90", "--key", "G major"];
    expect(await run([...argv, ...more, "--format", "WAV", "--count", "2", "--out", "out"], cli.value)).toBe(0);
    const [submit, list] = seen;
    expect(submit?.headers.get("idempotency-key")).toMatch(/^[0-9a-f-]{36}$/);
    expect(submit?.body).toEqual({
      type: "audio.custom",
      params: {
        type: "MUSIC",
        prompt: "calm",
        duration_ms: 30_000,
        lyrics: "[Verse]\nla",
        instrumental: true,
        sections: [{ start_ms: 0, end_ms: 1000, text: "intro" }],
        bpm: 90,
        musical_key: "G major",
        output_format: "WAV",
        count: 2,
      },
    });
    expect(list?.url.searchParams.get("root_job_id")).toBe("j1");
    expect([...cli.written.keys()]).toEqual(["out/j1-1.wav", "out/j1-2.wav"]);
    expect(cli.out.join("\n")).toContain("音频：out/j1-2.wav");
  });

  test("Job 失败时仍下载已买到的音频，退出 1，摘要写标准错误", async () => {
    const failed = job("FAILED", {
      type: "audio.custom",
      finished_at: "2026-12-13T10:00:09Z",
      failure: { code: "JOB_CHILD_FAILED", title: "子 Job 失败", retryable: true },
    });
    serve(failed, ["e1"]);
    const cli = io();
    expect(await run(["audio", "generate", "example", "--type", "SFX", "--prompt", "x", "--out", "o"], cli.value)).toBe(
      1,
    );
    expect([...cli.written.keys()]).toEqual(["o/j1-1.wav"]);
    expect(cli.err.join("\n")).toContain("失败原因：JOB_CHILD_FAILED");
  });

  test("服务端拒绝参数（如模型不支持）时不等待，退出 1；缺 --type、--prompt、--out、数字或 JSON 不合法退出 2", async () => {
    server.use(
      http.post(`${API}/api/games/:game/jobs`, () => problem(422, "AUDIO_MODEL_UNSUPPORTED", "所选模型不支持这次请求")),
    );
    const refused = io();
    const base = ["audio", "generate", "example", "--type", "VOICE", "--prompt", "x", "--out", "o"];
    expect(await run([...base, "--duration", "100"], refused.value)).toBe(1);
    expect(refused.err.join("\n")).toContain("AUDIO_MODEL_UNSUPPORTED");
    expect(refused.written.size).toBe(0);
    expect(await run(["audio", "generate", "example", "--prompt", "x", "--out", "o"], io().value)).toBe(2);
    expect(await run(["audio", "generate", "example", "--type", "SFX", "--out", "o"], io().value)).toBe(2);
    expect(await run(["audio", "generate", "example", "--type", "SFX", "--prompt", "x"], io().value)).toBe(2);
    expect(await run([...base, "--bpm", "1.5"], io().value)).toBe(2);
    expect(await run([...base, "--speakers", "{nope"], io().value)).toBe(2);
  });
});

describe("erp4 status", () => {
  const up = (beat: string | null) => ({
    database: { status: "UP", migration_version: "0001_init" },
    object_storage: { status: "UP" },
    worker: { status: "UP", last_heartbeat_at: beat },
    play_gateway: { status: "DISABLED", address: null },
  });
  const serve = (body: Record<string, unknown>) =>
    server.use(http.get(`${API}/api/system-status`, () => HttpResponse.json(body)));

  test("全部 UP（局域网试玩网关可为 DISABLED）退出 0", async () => {
    serve(up("2026-12-03T10:00:00Z"));
    const cli = io();
    expect(await run(["status"], cli.value)).toBe(0);
    expect(cli.out.join("\n")).toContain("就绪：是");
    const machine = io();
    expect(await run(["status", "--json"], machine.value)).toBe(0);
    expect(JSON.parse(machine.out.join(""))).toMatchObject({ ready: true, problems: [] });
  });

  test("有一项不是 UP：未就绪退出 1，指出该项与对应进程", async () => {
    serve({ ...up("2026-12-03T10:00:00Z"), worker: { status: "DOWN", last_heartbeat_at: null } });
    const cli = io();
    expect(await run(["status", "--json"], cli.value)).toBe(1);
    expect(JSON.parse(cli.out.join(""))).toMatchObject({
      ready: false,
      problems: [{ item: "worker", process: "worker" }],
    });
  });

  test("api 未响应（连接被拒、非 200、非 JSON）退出 1，不打印堆栈", async () => {
    server.use(http.get(`${API}/api/system-status`, () => HttpResponse.error()));
    const refused = io();
    expect(await run(["status"], refused.value)).toBe(1);
    expect(refused.out.join("\n")).toContain("api 未响应：无法连接 api");
    expect(refused.out.join("\n")).not.toContain("    at ");

    server.use(http.get(`${API}/api/system-status`, () => HttpResponse.text("bad gateway", { status: 502 })));
    const bad = io();
    expect(await run(["status", "--json"], bad.value)).toBe(1);
    expect(JSON.parse(bad.out.join(""))).toMatchObject({ ready: false, status: null });

    server.use(
      http.get(
        `${API}/api/system-status`,
        () => new HttpResponse("<html>", { headers: { "Content-Type": "application/json" } }),
      ),
    );
    const notJson = io();
    expect(await run(["status"], notJson.value)).toBe(1);
    expect(notJson.out.join("\n")).toContain("api 未响应");
  });

  test("--since：心跳早于本次启动算未就绪，不早于则就绪", async () => {
    serve(up("2026-12-03T10:00:00Z"));
    const stale = io();
    expect(await run(["status", "--since", "2026-12-03T10:00:30Z"], stale.value)).toBe(1);
    expect(stale.out.join("\n")).toContain("早于本次启动");
    expect(await run(["status", "--since", "2026-12-03T09:59:00Z"], io().value)).toBe(0);
    serve(up(null));
    expect(await run(["status", "--since", "2026-12-03T09:59:00Z"], io().value)).toBe(1);
  });

  test("--since 不是时间退出 2", async () => {
    const cli = io();
    expect(await run(["status", "--since", "昨天"], cli.value)).toBe(2);
    expect(cli.err).toEqual(["--since 须是 ISO 时间，收到「昨天」"]);
  });
});

describe("用法与帮助", () => {
  test("-h / --help 在任意位置退出 0，显示该命令的用法", async () => {
    for (const argv of [
      ["job", "wait", "--help"],
      ["job", "wait", "g", "j", "-h"],
      ["-h"],
      ["help"],
      ["api", "x", "--json", "--help"],
    ]) {
      const cli = io();
      expect(await run(argv, cli.value)).toBe(0);
      expect(cli.out.length).toBeGreaterThan(0);
    }
    const wait = io();
    await run(["job", "wait", "-h"], wait.value);
    expect(wait.out.join("\n")).toContain("用法：erp4 job wait <游戏> <job_id>");
  });

  test("通用帮助逐条列出命令表", async () => {
    const cli = io();
    await run(["help"], cli.value);
    for (const command of COMMANDS) expect(cli.out.join("\n")).toContain(command.usage);
  });

  test.each([
    [[], "用法：erp4 <命令>"],
    [["job"], "job 需要子命令：wait、trace"],
    [["job", "frob"], "未知子命令「job frob」（可选：wait、trace）"],
    [["dev"], "dev 需要子命令：seed、clear-items、new-game"],
    [["status", "--bogus"], "未知选项 --bogus"],
    [["job", "wait", "g", "j", "--timeout"], "--timeout 需要一个值"],
    [["--json"], "缺少命令（erp4 help 查看全部）"],
  ])("用法错误退出 2：%j", async (argv, message) => {
    const cli = io();
    expect(await run(argv, cli.value)).toBe(2);
    expect(cli.err.join("\n")).toContain(message);
  });

  test("每个子命令只接受自己的选项", async () => {
    expect(await run(["status", "--timeout", "3"], io().value)).toBe(2);
    expect(await run(["job", "wait", "g", "j", "--since", "x"], io().value)).toBe(2);
  });

  test("api 不可达：一行中文提示，退出 1，不打印堆栈", async () => {
    server.use(http.get(`${API}/api/openapi.json`, () => HttpResponse.error()));
    const cli = io();
    expect(await run(["openapi"], cli.value)).toBe(1);
    expect(cli.err).toHaveLength(1);
    expect(cli.err[0]).toContain("无法连接 api（http://127.0.0.1:5999）");
  });
});

test("erp4 api exposes the ETag alongside structured output for safe updates", async () => {
  server.use(
    http.get(`${API}/api/games/:game/image-settings`, () =>
      HttpResponse.json({ provider: "FAKE" }, { headers: { ETag: '"revision"' } }),
    ),
  );
  const cli = io();
  expect(await run(["api", "getImageSettings", "--param", "game_id=example", "--with-etag", "--json"], cli.value)).toBe(
    0,
  );
  expect(JSON.parse(cli.out.join(""))).toEqual({ etag: '"revision"', body: { provider: "FAKE" } });
});
