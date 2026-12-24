import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import spec from "@erp4/api-types/openapi.json" with { type: "json" };
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { humanize, run } from "../../src/main.ts";
import { nextSteps, renamed, renamedJobType, renamedJobTypes, templateJobTypes } from "../../src/new-game.ts";
import { API, io as makeIo } from "./io.ts";

const seen: Request[] = [];

const server = setupServer(
  http.get(`${API}/api/openapi.json`, () => HttpResponse.json(spec)),
  http.get(`${API}/api/games`, ({ request }) => {
    seen.push(request);
    return HttpResponse.json({
      items: [{ id: "example", title: "示例游戏", error_prefix: "EXAMPLE" }],
      total: 1,
      page: 1,
      page_size: 50,
    });
  }),
  http.get(`${API}/api/games/:gameId/products`, ({ params, request }) => {
    seen.push(request);
    if (params.gameId !== "example")
      return HttpResponse.json(
        { type: "about:blank", title: "游戏不存在", status: 404, code: "GAME_NOT_FOUND", request_id: "r1" },
        { status: 404, headers: { "Content-Type": "application/problem+json" } },
      );
    return HttpResponse.json({ items: [], total: 0, page: 1, page_size: 50 });
  }),
  http.post(`${API}/api/games/:gameId/items:clear`, async ({ request }) => {
    seen.push(request.clone());
    const body = (await request.json()) as { product_id: string };
    if (body.product_id === "held")
      return HttpResponse.json(
        {
          type: "about:blank",
          title: "件仍被引用",
          status: 409,
          code: "ITEM_HAS_HOLDERS",
          request_id: "r1",
          holders: [{ kind: "ALBUM", id: "a1", name: "第一册" }],
        },
        { status: 409, headers: { "Content-Type": "application/problem+json" } },
      );
    return HttpResponse.json({ deleted: 4 });
  }),
);

beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  server.resetHandlers();
  seen.length = 0;
});
afterAll(() => server.close());

function io(env: Record<string, string> = { ERP4_API_URL: API }, repoRoot?: string) {
  return makeIo({ env, ...(repoRoot === undefined ? {} : { repoRoot }) });
}

test("openapi prints the contract the api serves", async () => {
  const cli = io();
  expect(await run(["openapi"], cli.value)).toBe(0);
  expect(JSON.parse(cli.out.join(""))).toEqual(spec);
});

test("api calls an operation by its id with checked parameters", async () => {
  const cli = io();
  expect(await run(["api", "listGames", "--param", "page_size=50", "--json"], cli.value)).toBe(0);
  expect(JSON.parse(cli.out.join(""))).toMatchObject({ total: 1, items: [{ id: "example" }] });
  const [request] = seen;
  expect(new URL(request?.url ?? "").searchParams.get("page_size")).toBe("50");
  expect(request?.headers.get("x-request-id")).toMatch(/^[A-Za-z0-9._:-]+$/);
  expect(request?.headers.get("x-client")).toBeNull();
});

test("path parameters fill the path; people's output is a table", async () => {
  const cli = io();
  expect(await run(["api", "listGames"], cli.value)).toBe(0);
  expect(cli.out.join("")).toBe("id       title     error_prefix\nexample  示例游戏  EXAMPLE\n共 1 项");
  expect(await run(["api", "listProducts", "--param", "game_id=example"], cli.value)).toBe(0);
  expect(new URL(seen.at(-1)?.url ?? "").pathname).toBe("/api/games/example/products");
});

test("a problem answer is printed with its code and title, exit 1", async () => {
  const cli = io();
  expect(await run(["api", "listProducts", "--param", "game_id=nope"], cli.value)).toBe(1);
  expect(cli.err.join("")).toBe("错误 404 GAME_NOT_FOUND：游戏不存在");
});

test.each([
  [["api", "noSuchOperation"], "合同里没有 operationId「noSuchOperation」（erp4 openapi 可查看全部）"],
  [["api", "listProducts"], "缺少必填参数：game_id"],
  [["api", "listGames", "--param", "bogus=1"], "接口不接受参数「bogus」"],
  [["api", "listGames", "--param", "page"], "--param 需要 名=值"],
  [["frobnicate"], "未知命令「frobnicate」"],
])("usage mistakes exit 2: %j", async (argv, message) => {
  const cli = io();
  expect(await run(argv, cli.value)).toBe(2);
  expect(cli.err).toEqual([message]);
});

test("the api address must be configured", async () => {
  const cli = io({});
  expect(await run(["openapi"], cli.value)).toBe(2);
  expect(cli.err).toEqual(["ERP4_API_URL 未设置（见 .env.example）"]);
});

test("humanize shows non-page bodies as indented JSON", () => {
  expect(humanize({ ok: true })).toBe('{\n  "ok": true\n}');
});

test("dev clear-items posts D1 as the CLI with the product typed twice", async () => {
  const cli = io();
  expect(
    await run(["dev", "clear-items", "--game", "example", "--product", "note", "--confirm", "note"], cli.value),
  ).toBe(0);
  expect(cli.out).toEqual(["已清空 example/note 的 4 件"]);
  const [request] = seen;
  expect(new URL(request?.url ?? "").pathname).toBe("/api/games/example/items:clear");
  expect(request?.headers.get("x-client")).toBe("CLI");
  expect(await request?.json()).toEqual({ product_id: "note", confirm: "note" });
});

test("dev clear-items prints the holders of a refusal, exit 1; without --confirm nothing is sent", async () => {
  const cli = io();
  expect(
    await run(["dev", "clear-items", "--game", "example", "--product", "held", "--confirm", "held"], cli.value),
  ).toBe(1);
  expect(cli.err.join("\n")).toBe("错误 409 ITEM_HAS_HOLDERS：件仍被引用\n  持有者 ALBUM 第一册（a1）");
  seen.length = 0;
  const unconfirmed = io();
  expect(await run(["dev", "clear-items", "--game", "example", "--product", "note"], unconfirmed.value)).toBe(2);
  expect(unconfirmed.err).toEqual(["清空不可恢复：请用 --confirm note 再输入一遍产品 id"]);
  expect(await run(["api", "listGames", "--game", "x"], unconfirmed.value)).toBe(2);
  expect(seen).toEqual([]);
});

// 隔离提交钩子的 GIT_INDEX_FILE 等环境变量，夹具只写临时仓库。
function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, {
    cwd,
    env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
    encoding: "utf8",
  });
}

test("dev new-game copies and renames the template without the api, then prints the next steps", async () => {
  const root = await mkdtemp(join(tmpdir(), "erp4-new-game-"));
  try {
    const template = join(root, "games", "example");
    await mkdir(join(template, "src", "shared"), { recursive: true });
    await mkdir(join(template, "node_modules", "dep"), { recursive: true });
    await writeFile(join(template, "package.json"), '{ "name": "@erp4/game-example" }\n');
    await writeFile(
      join(template, "module.ts"),
      'export const exampleGame = defineGame({ id: "example" }); // Example\n',
    );
    await writeFile(join(template, "src", "shared", "index.ts"), 'export const FORMAT = "example.pinned";\n');
    const original = Buffer.from([255, 0, ...Buffer.from("example")]);
    await writeFile(join(template, "piece.png"), original);
    git(root, "init", "-q");
    git(root, "add", "--", "games/example");
    await writeFile(join(template, "module.ts"), "// local draft");
    await mkdir(join(template, "docs/research/local"), { recursive: true });
    await writeFile(join(template, "docs/research/local/trial.md"), "private research");
    await writeFile(join(template, "src/draft.ts"), "// draft");
    await writeFile(join(template, "node_modules", "dep", "index.js"), "skipped\n");
    await writeFile(join(template, "tsconfig.tsbuildinfo"), "{}\n");
    const cli = io({}, root);
    expect(await run(["dev", "new-game", "space-cats"], cli.value)).toBe(0);
    expect(cli.out[0]).toBe("已生成 games/space-cats（4 个文件）。下一步：");
    expect(cli.out.join("\n")).toContain("spaceCatsGame");
    const dir = join(root, "games", "space-cats");
    expect(await readFile(join(dir, "module.ts"), "utf8")).toBe(
      'export const spaceCatsGame = defineGame({ id: "space-cats" }); // SpaceCats\n',
    );
    expect(await readFile(join(dir, "package.json"), "utf8")).toBe('{ "name": "@erp4/game-space-cats" }\n');
    expect(await readFile(join(dir, "src", "shared", "index.ts"), "utf8")).toContain('"space-cats.pinned"');
    expect(await readFile(join(dir, "piece.png"))).toEqual(original);
    await expect(readFile(join(dir, "docs/research/local/trial.md"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(join(dir, "src/draft.ts"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(join(dir, "node_modules", "dep", "index.js"), "utf8")).rejects.toThrow();
    await expect(readFile(join(dir, "tsconfig.tsbuildinfo"), "utf8")).rejects.toThrow();

    await symlink("module.ts", join(template, "shortcut"));
    git(root, "add", "--", "games/example/shortcut");
    const invalid = io({}, root);
    expect(await run(["dev", "new-game", "bad-template"], invalid.value)).toBe(1);
    expect(invalid.err[0]).toContain("shortcut");
    await expect(readdir(join(root, "games/bad-template"))).rejects.toMatchObject({ code: "ENOENT" });

    const again = io({}, root);
    expect(await run(["dev", "new-game", "space-cats"], again.value)).toBe(1);
    expect(again.err).toEqual(["games/space-cats 已存在"]);
    const bad = io({}, root);
    expect(await run(["dev", "new-game", "Space_Cats"], bad.value)).toBe(1);
    expect(bad.err).toEqual(["游戏 id「Space_Cats」须为 kebab-case（如 space-cats）"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("renamed keeps each spelling of the template", () => {
  expect(renamed("EXAMPLE_X Example exampleGame example.pinned @erp4/game-example", "space-cats")).toBe(
    "SPACE_CATS_X SpaceCats spaceCatsGame space-cats.pinned @erp4/game-space-cats",
  );
  // 工具声明的字段 `examples` 不是模板名，原样保留。
  expect(renamed("examples: [] example_tally", "space-cats")).toBe("examples: [] space-cats_tally");
});

const TEMPLATE_DIR = fileURLToPath(new URL("../../../../games/example", import.meta.url));

test("the template's declared Job types are found; referenced platform types are not", async () => {
  // 不锁模板有哪些 Job：每个 defineJob 声明都找到、互不重复，只被引用的平台类型不在其中。
  const source = await readFile(join(TEMPLATE_DIR, "module.ts"), "utf8");
  const types = templateJobTypes(source);
  expect(types.length).toBeGreaterThan(0);
  expect(types).toHaveLength(source.split("defineJob(").length - 1);
  expect(new Set(types).size).toBe(types.length);
  expect(source).toContain('"images.generate"');
  expect(types).not.toContain("images.generate");
});

test("Job type names are renamed as whole words into the game's namespace", () => {
  const types = ["example.notes_write", "example.art_draw", "example.arts_draw"];
  expect(
    renamedJobTypes(
      'type: "example.notes_write" ["example.art_draw"] `example.arts_draw` example.notes_write, notes.txt notes.tallied images.generate art.ts',
      types,
      "space-cats",
    ),
  ).toBe(
    'type: "space_cats.notes_write" ["space_cats.art_draw"] `space_cats.arts_draw` space_cats.notes_write, ' +
      "notes.txt notes.tallied images.generate art.ts",
  );
  expect(nextSteps("space-cats").join("\n")).toContain("命名空间 space_cats，如 space_cats.notes_write");
});

test("dev new-game on the real template leaves no example Job type behind", async () => {
  const root = await mkdtemp(join(tmpdir(), "erp4-new-game-real-"));
  try {
    const repo = join(TEMPLATE_DIR, "../..");
    const paths = git(repo, "ls-files", "-z", "--", "games/example").split("\0").filter(Boolean);
    git(repo, "checkout-index", `--prefix=${root}/`, "--", ...paths);
    git(root, "init", "-q");
    git(root, "add", "--", "games/example");
    const cli = io({}, root);
    expect(await run(["dev", "new-game", "space-cats"], cli.value)).toBe(0);
    const dir = join(root, "games", "space-cats");
    const module = await readFile(join(dir, "module.ts"), "utf8");
    // 模板的每个 Job 类型按序改到命名空间（不锁模板有哪些类型）。
    const templateTypes = templateJobTypes(await readFile(join(root, "games/example/module.ts"), "utf8"));
    expect(templateJobTypes(module)).toEqual(templateTypes.map((type) => renamedJobType(type, "space-cats")));
    expect(module).toContain('child_types: ["images.generate"]');
    expect(module).toContain('entry_type: "space_cats.art_draw"');
    // 接入测试（ADR-0027 §7）随模板复制：游戏变量与 Job 类型（用例、替身键）跟着改名，平台类型不动。
    const contract = await readFile(join(dir, "test", "unit", "job-contract.test.ts"), "utf8");
    expect(contract).toContain('import { spaceCatsGame } from "../../module.ts";');
    expect(contract).toContain("describeJobContract(spaceCatsGame, [");
    expect(contract).toContain('type: "space_cats.notes_write"');
    expect(contract).toContain('stubs: { "space_cats.notes_write": noteWritten }');
    expect(contract).toContain('"images.generate": images');
    // 说明、工具与工具接入测试（ADR-0027 §6、§8）随模板复制：游戏变量跟着改名，工具名不变。
    expect(module).toContain("tools: TOOLS,");
    expect(await readFile(join(dir, "src", "server", "tools", "index.ts"), "utf8")).toContain("export const TOOLS");
    expect(await readFile(join(dir, "test", "unit", "tool-contract.test.ts"), "utf8")).toContain(
      "describeToolContract(spaceCatsGame);",
    );
    expect(await readFile(join(dir, "README.md"), "utf8")).toMatch(/^# space-cats/);
    const old = /(?<![\w.])(notes\.(write|compose|collect|make|batch|tally)|arts?\.(draw|pick))(?!\w)/;
    const entries = await readdir(dir, { recursive: true, withFileTypes: true });
    for (const entry of entries.filter((e) => e.isFile())) {
      const text = await readFile(join(entry.parentPath, entry.name), "utf8");
      expect({ file: entry.name, match: old.exec(text)?.[0] ?? null }).toEqual({ file: entry.name, match: null });
      expect({ file: entry.name, field: text.includes("space-catss") }).toEqual({ file: entry.name, field: false });
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

const planEntry = {
  product_id: "note",
  kind: "IMPACT",
  renamed_to: null,
  attribute_renames: [],
  recheck: false,
  changes: [{ category: "IMPACT", path: "attributes.power.constraints", before: { max: 100 }, after: { max: 50 } }],
  impact: { items: 4, noncompliant: 2, samples: [{ item_id: "i1", codes: ["RANGE:power"] }] },
  job_id: null,
  digest: "d1",
};

test("products plan lists every game's entries with their differences and samples", async () => {
  server.use(
    http.get(`${API}/api/games/example/product-plan`, () =>
      HttpResponse.json({ entries: [planEntry], computed_at: "2026-12-13T00:00:00Z" }),
    ),
  );
  const cli = io();
  expect(await run(["products", "plan"], cli.value)).toBe(0);
  expect(cli.out.join("\n")).toContain("example：1 条待确认");
  expect(cli.out.join("\n")).toContain("影响旧件 note：4 件，其中 2 件按属性与媒体判不合规");
  expect(cli.out.join("\n")).toContain("不合规 i1：RANGE:power");
});

test("products apply quotes the plan's digest and the backfill, waits for the Job and reports the counts", async () => {
  let body: unknown;
  server.use(
    http.get(`${API}/api/games/example/product-plan`, () =>
      HttpResponse.json({ entries: [planEntry], computed_at: "2026-12-13T00:00:00Z" }),
    ),
    http.post(`${API}/api/games/example/products/note\\:apply`, async ({ request }) => {
      seen.push(request.clone());
      body = await request.json();
      return HttpResponse.json({ id: "j1", state: "QUEUED" }, { status: 202 });
    }),
    http.get(`${API}/api/games/example/jobs/j1`, () =>
      HttpResponse.json({
        id: "j1",
        type: "products.apply",
        state: "SUCCEEDED",
        created_at: "2026-12-13T00:00:00Z",
        started_at: "2026-12-13T00:00:00Z",
        finished_at: "2026-12-13T00:00:01Z",
        outputs: { count: 0, first: null },
        failure: null,
        result: { kind: "IMPACT", items_affected: 4, items_trashed: 2 },
      }),
    ),
  );
  const cli = makeIo({ files: { "map.json": '{"i1":"A","i2":"B"}' } });
  expect(
    await run(
      [
        ...["products", "apply", "--game", "example", "--product", "note", "--confirm", "note"],
        ...["--backfill", "level=3", "--backfill-file", "faction=@map.json"],
      ],
      cli.value,
    ),
  ).toBe(0);
  expect(body).toEqual({ plan_digest: "d1", backfill: { level: 3, faction: { i1: "A", i2: "B" } } });
  expect(seen[0]?.headers.get("x-client")).toBe("CLI");
  expect(cli.out.at(-1)).toBe("已完成：涉及 4 件，其中 2 件进了回收站");
});

test("products apply without the product typed twice sends nothing, and a product not in the plan exits 1", async () => {
  const cli = io();
  expect(await run(["products", "apply", "--game", "example", "--product", "note"], cli.value)).toBe(2);
  expect(cli.err[0]).toContain("--confirm note");
  server.use(
    http.get(`${API}/api/games/example/product-plan`, () => HttpResponse.json({ entries: [], computed_at: null })),
  );
  const missing = io();
  expect(
    await run(["products", "apply", "--game", "example", "--product", "note", "--confirm", "note"], missing.value),
  ).toBe(1);
  expect(missing.err[0]).toContain("计划里没有产品「note」");
});

test("products recheck posts G14 and prints the entry", async () => {
  server.use(
    http.post(`${API}/api/games/example/products/note\\:recheck`, () =>
      HttpResponse.json({ entries: [{ ...planEntry, recheck: true }], computed_at: null }),
    ),
  );
  const cli = io();
  expect(await run(["products", "recheck", "--game", "example", "--product", "note"], cli.value)).toBe(0);
  expect(cli.out[0]).toContain("（按新代码重校）");
});

const retirement = {
  game_id: "old-game",
  title: "旧游戏",
  first_seen_at: "2026-12-01T00:00:00Z",
  last_seen_at: "2026-12-20T00:00:00Z",
  modules: [
    { module: "items", rows: 12, objects: 3, bytes: 2 * 1024 * 1024 },
    { module: "jobs", rows: 40, objects: 0, bytes: 0 },
  ],
  cost: { status: "CONFIRMED", micros: { USD: 1_500_000 } },
  plan_digest: "g1",
};

test("games retire plan lists the retiring games with each module's counts and the spent generation cost", async () => {
  server.use(
    http.get(`${API}/api/game-retirements`, () =>
      HttpResponse.json({ items: [retirement], total: 1, page: 1, page_size: 100 }),
    ),
  );
  const cli = io();
  expect(await run(["games", "retire", "plan"], cli.value)).toBe(0);
  const output = cli.out.join("\n");
  expect(output).toContain("old-game（旧游戏）");
  expect(output).toContain("items：12 行，3 个对象，2.0 MiB");
  expect(output).toContain("1.50 USD");
});

test("games retire plan with nothing retiring says so", async () => {
  server.use(
    http.get(`${API}/api/game-retirements`, () => HttpResponse.json({ items: [], total: 0, page: 1, page_size: 100 })),
  );
  const cli = io();
  expect(await run(["games", "retire", "plan"], cli.value)).toBe(0);
  expect(cli.out).toEqual(["没有待下线的游戏"]);
});

test("games retire apply quotes the plan's digest, waits for the Job through a live game's path and reports", async () => {
  let body: unknown;
  server.use(
    http.get(`${API}/api/game-retirements`, () =>
      HttpResponse.json({ items: [retirement], total: 1, page: 1, page_size: 100 }),
    ),
    http.post(`${API}/api/game-retirements/old-game\\:apply`, async ({ request }) => {
      seen.push(request.clone());
      body = await request.json();
      return HttpResponse.json({ id: "j9", state: "QUEUED" }, { status: 202 });
    }),
    http.get(`${API}/api/games/example/jobs/j9`, () =>
      HttpResponse.json({
        id: "j9",
        type: "games.retire",
        state: "SUCCEEDED",
        created_at: "2026-12-23T00:00:00Z",
        started_at: "2026-12-23T00:00:00Z",
        finished_at: "2026-12-23T00:00:01Z",
        outputs: { count: 0, first: null },
        failure: null,
        result: {},
      }),
    ),
  );
  const cli = io();
  expect(await run(["games", "retire", "apply", "--game", "old-game", "--confirm", "old-game"], cli.value)).toBe(0);
  expect(body).toEqual({ plan_digest: "g1" });
  expect(seen.find((r) => r.method === "POST")?.headers.get("x-client")).toBe("CLI");
  expect(cli.out.at(-1)).toBe("已下线 old-game");
});

test("games retire apply without the game typed twice sends nothing, and a game not retiring exits 1", async () => {
  const cli = io();
  expect(await run(["games", "retire", "apply", "--game", "old-game"], cli.value)).toBe(2);
  expect(cli.err[0]).toContain("--confirm old-game");
  server.use(
    http.get(`${API}/api/game-retirements`, () => HttpResponse.json({ items: [], total: 0, page: 1, page_size: 100 })),
  );
  const missing = io();
  expect(await run(["games", "retire", "apply", "--game", "old-game", "--confirm", "old-game"], missing.value)).toBe(1);
  expect(missing.err[0]).toContain("没有待下线的游戏「old-game」");
});

test("games without a subcommand lists them", async () => {
  const cli = io();
  expect(await run(["games"], cli.value)).toBe(2);
  expect(cli.err[0]).toContain("retire plan");
});
