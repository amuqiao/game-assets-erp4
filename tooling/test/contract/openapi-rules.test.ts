// OpenAPI rules (ADR-0006 §3, ADR-0008 §4, ADR-0041 §5) on the generated document, the cumulative ADR-0040 comparison
// at the delivered milestone, and one broken sample per rule to prove each check fires.
import { PROBLEM_EXTENSIONS } from "@erp4/platform";
import { beforeAll, describe, expect, test } from "vitest";
import { generateContract } from "../../contract.ts";
import { CONTRACT_MILESTONE } from "../../contract-milestone.ts";
import { type Inventory, parseInventory, readCapabilities, readInventory } from "../../inventory.ts";
import { checkOpenApi, type OpenApiDocument, type RuleContext } from "../../openapi-rules.ts";

const inventory = readInventory();
const context: RuleContext = {
  inventory,
  milestone: CONTRACT_MILESTONE,
  capabilities: readCapabilities(),
  problemExtensions: PROBLEM_EXTENSIONS.map((e) => e.member),
};

let document: OpenApiDocument;
beforeAll(async () => {
  document = (await generateContract()).document as OpenApiDocument;
});

describe("the generated document", () => {
  test("breaks no rule and matches ADR-0040 up to the delivered milestone", () => {
    expect(checkOpenApi(document, context)).toEqual({ violations: [], devOperations: 0 });
  });

  test("M1, M2 and M3 deliver exactly their 5 + 16 + 19 endpoints", () => {
    const delivered = inventory.rows.filter((r) => r.milestone === CONTRACT_MILESTONE).map((r) => r.id);
    expect(CONTRACT_MILESTONE).toBe("M3");
    expect(delivered.sort()).toEqual(
      [
        "A1",
        "A2",
        "A3",
        "A4",
        "A6",
        "A7",
        "A8",
        "A9",
        "A10",
        "A11",
        "A12",
        "A14",
        "A16",
        "A17",
        "A18",
        "A19",
        "G6",
        "G7",
        "J12",
      ].sort(),
    );
    const operations = Object.entries(document.paths ?? {}).flatMap(([path, item]) =>
      Object.keys(item).map((method) => `${method.toUpperCase()} ${path}`),
    );
    expect(operations.sort()).toEqual(
      inventory.rows
        .filter((r) => ["M1", "M2", "M3"].includes(r.milestone))
        .map((r) => `${r.method} ${r.path}`)
        .sort(),
    );
  });
});

describe("ADR-0040 as data", () => {
  test("has the 79 endpoints of §2.12 with their milestones", () => {
    const count = (m: string) => inventory.rows.filter((r) => r.milestone === m).length;
    expect(inventory.rows).toHaveLength(79);
    expect(["M1", "M2", "M3", "M4", "M5"].map(count)).toEqual([5, 16, 19, 11, 28]);
    expect(new Set(inventory.rows.map((r) => r.id)).size).toBe(79);
  });
});

// ---- broken samples ----

// biome-ignore lint/suspicious/noExplicitAny: broken samples are free-form JSON each case mutates in its own way.
type Sample = Record<string, any>;

const problem = { content: { "application/problem+json": { schema: { $ref: "#/components/schemas/Problem" } } } };
const page = [
  { name: "page", in: "query", schema: { type: "integer", format: "int32" } },
  { name: "page_size", in: "query", schema: { type: "integer", format: "int32" } },
];
const pageBody = {
  type: "object",
  properties: {
    items: { type: "array", items: { $ref: "#/components/schemas/Game" } },
    total: { type: "integer", format: "int64" },
    page: { type: "integer", format: "int32" },
    page_size: { type: "integer", format: "int32" },
  },
  required: ["items", "total", "page", "page_size"],
};

/** A valid M1-sized sample: G1 only, with a tiny inventory. */
function sample(): { doc: Sample; ctx: RuleContext } {
  const doc = {
    paths: {
      "/api/games": {
        get: {
          parameters: [...page],
          responses: { 200: { content: { "application/json": { schema: pageBody } } }, 400: problem, 500: problem },
        },
      },
    },
    components: {
      schemas: {
        Game: { type: "object", properties: { id: { type: "string" }, title: { type: "string" } } },
        Problem: { type: "object", properties: { type: {}, title: {}, status: {}, code: {}, request_id: {} } },
      },
    },
  };
  const text = [
    "#### 2.1 games",
    "| G1 | GET | `/api/games` | x | — | `Page<Game>` | — | | C-games-01 | SERVER | M1 |",
    "| G4 | GET | `/presets` | x | — | `Page<Preset>` | — | | C-production-13 | SERVER | M2 |",
    "| J1 | GET | `/jobs` | x | `state[]`；sort ∈ `created_at` | `Page<Job>` | — | | C-production-16 | AGG | M1 |",
    "| J3 | POST | `/jobs` | x | `{ type }` | `Job` | — | | C-production-01 | STATE、SAME | M1 |",
    "#### 5.1 自定义方法与 `validate_only`",
    "| jobs | `jobs/{id}:retry` |",
    "接受 `validate_only` 查询参数的端点（穷举）：`POST /jobs`。",
    "#### 5.5 无游戏前缀与单例路径（穷举）",
    "- 无游戏前缀：`/api/games`、`/api/play/*`。",
    "- 单例路径：`/image-settings`。",
  ].join("\n");
  const parsed: Inventory = parseInventory(text);
  const ctx: RuleContext = { ...context, inventory: parsed, milestone: "M1" };
  return { doc, ctx };
}

const jobsList = () => ({
  get: {
    parameters: [
      ...page,
      {
        name: "sort",
        in: "query",
        schema: { type: "array", items: { type: "string", enum: ["created_at", "-created_at"] } },
      },
    ],
    responses: { 200: { content: { "application/json": { schema: pageBody } } }, 400: problem },
  },
  post: {
    parameters: [
      { name: "x-client", in: "header", required: true, schema: { type: "string", enum: ["WORKBENCH", "CLI"] } },
    ],
    responses: { 202: { content: { "application/json": { schema: { type: "object" } } } }, 422: problem },
  },
});

function violations(mutate: (doc: Sample) => void): string[] {
  const { doc, ctx } = sample();
  doc.paths["/api/games/{game_id}/jobs"] = jobsList();
  mutate(doc);
  return [...checkOpenApi(doc as OpenApiDocument, ctx).violations];
}

describe("each rule fires on a broken sample", () => {
  test("the valid sample passes", () => {
    expect(violations(() => undefined)).toEqual([]);
  });

  const cases: [string, (doc: Sample) => void][] = [
    ["game-prefix", (d) => (d.paths["/api/presets-x"] = d.paths["/api/games"])],
    ["path-kebab", (d) => (d.paths["/api/games/{game_id}/jobTypes"] = d.paths["/api/games"])],
    ["path-plural", (d) => (d.paths["/api/games/{game_id}/preset"] = d.paths["/api/games"])],
    [
      "custom-method",
      (d) =>
        (d.paths["/api/games/{game_id}/jobs/{job_id}:explode"] = { post: d.paths["/api/games/{game_id}/jobs"].post }),
    ],
    ["snake-case", (d) => (d.components.schemas.Game.properties.gameTitle = { type: "string" })],
    ["enum-upper", (d) => (d.components.schemas.Game.properties.state = { type: "string", enum: ["queued"] })],
    ["number-format", (d) => (d.components.schemas.Game.properties.count = { type: "integer" })],
    [
      "typed-params",
      (d) => d.paths["/api/games"].get.parameters.push({ name: "root_only", in: "query", schema: { type: "string" } }),
    ],
    ["x-client", (d) => (d.paths["/api/games/{game_id}/jobs"].post.parameters = [])],
    ["pagination", (d) => (d.paths["/api/games"].get.parameters = [])],
    ["sort", (d) => d.paths["/api/games"].get.parameters.push(d.paths["/api/games/{game_id}/jobs"].get.parameters[2])],
    ["sort", (d) => d.paths["/api/games/{game_id}/jobs"].get.parameters.pop()],
    [
      "problem",
      (d) => (d.paths["/api/games"].get.responses[400] = { content: { "application/json": { schema: {} } } }),
    ],
    ["problem", (d) => (d.components.schemas.Problem.properties.context = {})],
    ["dev", (d) => (d.paths["/api/games/{game_id}/jobs"].post.tags = ["dev"])],
    ["x-extension", (d) => (d.components.schemas.Game["x-enum-titles"] = {})],
    ["inventory", (d) => (d.paths["/api/games/{game_id}/presets"] = d.paths["/api/games"])],
    ["inventory", (d) => delete d.paths["/api/games/{game_id}/jobs"].post],
    ["blacklist", (d) => (d.components.schemas.Game.properties.label = { type: "string" })],
    [
      "validate-only",
      (d) =>
        d.paths["/api/games"].get.parameters.push({ name: "validate_only", in: "query", schema: { type: "boolean" } }),
    ],
  ];
  test.each(cases)("%s", (rule, mutate) => {
    const found = violations(mutate);
    expect(
      found.some((v) => v.startsWith(`${rule}:`)),
      found.join("\n"),
    ).toBe(true);
  });

  test("appearance icon and color are allowed in responses", () => {
    expect(
      violations((d) => {
        d.components.schemas.Game.properties.appearance = {
          type: "object",
          properties: { icon: { type: "string", enum: ["STAR"] }, color: { type: "string", enum: ["CYAN"] } },
        };
      }),
    ).toEqual([]);
  });

  test("inventory rows need a known capability, admission code and milestone", () => {
    const { doc, ctx } = sample();
    const broken = parseInventory(
      "#### 2.1 games\n| G1 | GET | `/api/games` | x | — | `Page<Game>` | — | | C-nope-99 | MAGIC | M9 |\n" +
        "#### 5.1 x\n接受 `validate_only` 查询参数的端点：\n#### 5.5 x\n- 无游戏前缀：`/api/games`\n- 单例路径：`/x`",
    );
    const found = checkOpenApi(doc as OpenApiDocument, { ...ctx, inventory: broken }).violations;
    expect(found).toEqual(
      expect.arrayContaining([
        "inventory: G1 capability C-nope-99 is not in requirements §3",
        "inventory: G1 admission MAGIC is unknown",
        "inventory: G1 milestone M9",
      ]),
    );
  });
});
