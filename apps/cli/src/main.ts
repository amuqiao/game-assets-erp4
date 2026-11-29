#!/usr/bin/env node
// erp4 CLI (ADR-0038 §2): talks to the api over HTTP only. `erp4 openapi` prints the contract (how AI assistants
// discover the api); `erp4 api <operationId>` calls any operation of it, its parameters checked against the contract.
// Every request carries `X-Request-Id`; writes declare `X-Client: CLI` (ADR-0039). Output is for people by default,
// JSON with `--json`.
import { fileURLToPath } from "node:url";
import type { components } from "@erp4/api-types";
import { NewGameError, newGame, nextSteps } from "./new-game.ts";
import { httpSeedClient, SEEDS } from "./seed.ts";

type OpenApi = components["schemas"]["OpenApiDocument"];
type Problem = components["schemas"]["Problem"];

export interface Io {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
  /** The repository root `dev new-game` writes into; the checkout this CLI runs from by default. */
  readonly repoRoot?: string;
}

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

const USAGE = `用法：erp4 <命令>

  openapi                                   打印 api 的 OpenAPI 合同（JSON）
  api <operationId> [--param 名=值]... [--json]
                                            按合同调用一个接口；--param 可重复（数组参数重复给出）
  dev seed [游戏]...                        经 api 提交免费 Job 写入种子数据（不传则全部游戏；可重复运行）
  dev clear-items --game 游戏 --product 产品 --confirm 产品
                                            物理清空某产品的全部件（含回收站）；--confirm 再输入一遍产品 id；
                                            有任何持有者（册、产物、未完成的 Job）整体拒绝并列出持有者
  dev new-game <id>                         复制 games/example 为新游戏并改名（只生成文件，打印接入步骤）
  help                                      显示本帮助

api 地址取自环境变量 ERP4_API_URL（见 .env.example）；dev new-game 不调用 api。`;

/** A usage or contract mistake: reported as one line, exit code 2. */
class UsageError extends Error {}

interface Parameter {
  readonly name: string;
  readonly in: "path" | "query" | "header" | "cookie";
  readonly required?: boolean;
}

interface Operation {
  readonly method: string;
  readonly path: string;
  readonly parameters: readonly Parameter[];
}

const METHODS = ["get", "put", "post", "delete", "patch", "head", "options", "trace"] as const;
const READS = new Set(["GET", "HEAD"]);

function apiUrl(env: Io["env"]): string {
  const url = env.ERP4_API_URL;
  if (url === undefined || url === "") throw new UsageError("ERP4_API_URL 未设置（见 .env.example）");
  return url.replace(/\/+$/, "");
}

function describeProblem(status: number, body: unknown): string {
  if (typeof body !== "object" || body === null || !("code" in body)) return `错误 ${status}：${String(body)}`;
  const problem = body as Problem & { holders?: { kind: string; id: string; name: string }[] };
  const lines = [`错误 ${status} ${problem.code}：${problem.title}`];
  if (problem.detail) lines.push(problem.detail);
  for (const error of problem.errors ?? []) lines.push(`  ${error.pointer}：${error.message}`);
  for (const holder of problem.holders ?? []) lines.push(`  持有者 ${holder.kind} ${holder.name}（${holder.id}）`);
  return lines.join("\n");
}

/** One HTTP call; a failure is written to stderr and comes back as `undefined`. */
async function request(io: Io, method: string, url: string, headers: Record<string, string> = {}, body?: unknown) {
  const response = await fetch(url, {
    method,
    headers: {
      Accept: "application/json, application/problem+json",
      "X-Request-Id": crypto.randomUUID(),
      ...(READS.has(method) ? {} : { "X-Client": "CLI" }),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const type = response.headers.get("content-type") ?? "";
  const answer: unknown = type.includes("json") ? await response.json() : await response.text();
  if (response.ok) return answer;
  io.err(describeProblem(response.status, answer));
  return undefined;
}

function findOperation(spec: OpenApi, operationId: string): Operation {
  const paths = (spec.paths ?? {}) as Record<
    string,
    Record<string, { operationId?: string; parameters?: Parameter[] }>
  >;
  for (const [path, item] of Object.entries(paths))
    for (const method of METHODS) {
      const operation = item[method];
      if (operation?.operationId === operationId)
        return { method: method.toUpperCase(), path, parameters: operation.parameters ?? [] };
    }
  throw new UsageError(`合同里没有 operationId「${operationId}」（erp4 openapi 可查看全部）`);
}

/** Options of `dev clear-items` (each takes a value). */
const VALUE_OPTIONS = ["--game", "--product", "--confirm"] as const;
type ValueOption = (typeof VALUE_OPTIONS)[number];

function parseArgs(args: readonly string[]) {
  const params: [string, string][] = [];
  const positional: string[] = [];
  const values = new Map<ValueOption, string>();
  let json = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    if (arg === "--json") json = true;
    else if (arg === "--param") {
      const pair = args[++i];
      const at = pair?.indexOf("=") ?? -1;
      if (pair === undefined || at <= 0) throw new UsageError("--param 需要 名=值");
      params.push([pair.slice(0, at), pair.slice(at + 1)]);
    } else if ((VALUE_OPTIONS as readonly string[]).includes(arg)) {
      const value = args[++i];
      if (value === undefined || value.startsWith("--")) throw new UsageError(`${arg} 需要一个值`);
      if (values.has(arg as ValueOption)) throw new UsageError(`${arg} 重复`);
      values.set(arg as ValueOption, value);
    } else if (arg.startsWith("--")) throw new UsageError(`未知选项 ${arg}`);
    else positional.push(arg);
  }
  return { params, json, positional, values };
}

function buildRequest(base: string, operation: Operation, params: readonly [string, string][]) {
  const declared = new Map(operation.parameters.map((parameter) => [parameter.name, parameter]));
  const query = new URLSearchParams();
  const headers: Record<string, string> = {};
  let path = operation.path;
  for (const [name, value] of params) {
    const parameter = declared.get(name);
    if (parameter === undefined) throw new UsageError(`接口不接受参数「${name}」`);
    if (parameter.in === "path") path = path.replace(`{${name}}`, encodeURIComponent(value));
    else if (parameter.in === "query") query.append(name, value);
    else if (parameter.in === "header") headers[name] = value;
    else throw new UsageError(`不支持 ${parameter.in} 参数「${name}」`);
  }
  const missing = operation.parameters.filter((p) => p.required && !params.some(([name]) => name === p.name));
  if (missing.length > 0) throw new UsageError(`缺少必填参数：${missing.map((p) => p.name).join("、")}`);
  return { url: `${base}${path}${query.size > 0 ? `?${query}` : ""}`, headers };
}

/** Terminal columns of a text: CJK and full-width characters take two. */
const columnsOf = (text: string) => [...text].reduce((n, ch) => n + ((ch.codePointAt(0) ?? 0) >= 0x2e80 ? 2 : 1), 0);

const isScalar = (value: unknown) => value === null || ["string", "number", "boolean"].includes(typeof value);

/** People's view: a page becomes a table of its scalar fields; anything else is indented JSON. */
export function humanize(body: unknown): string {
  if (typeof body !== "object" || body === null || !("items" in body) || !Array.isArray(body.items))
    return JSON.stringify(body, null, 2);
  const items = body.items as Record<string, unknown>[];
  const total = "total" in body ? body.total : items.length;
  if (items.length === 0) return `（空）共 ${total} 项`;
  const columns = Object.keys(items[0] ?? {}).filter((key) => items.every((item) => isScalar(item[key])));
  const rows = [columns, ...items.map((item) => columns.map((key) => String(item[key] ?? "")))];
  const widths = columns.map((_, c) => Math.max(...rows.map((row) => columnsOf(row[c] as string))));
  const lines = rows.map((row) =>
    row
      .map((cell, c) => cell + " ".repeat((widths[c] as number) - columnsOf(cell)))
      .join("  ")
      .trimEnd(),
  );
  return `${lines.join("\n")}\n共 ${total} 项`;
}

const CLEAR_USAGE = "用法：erp4 dev clear-items --game 游戏 --product 产品 --confirm 产品";

/** `dev clear-items`: D1 with the product id typed twice (the second time is the confirmation the api checks). */
async function clearItems(base: string, values: ReadonlyMap<ValueOption, string>, io: Io): Promise<number> {
  const game = values.get("--game");
  const product = values.get("--product");
  const confirm = values.get("--confirm");
  if (game === undefined || product === undefined) throw new UsageError(CLEAR_USAGE);
  if (confirm === undefined) throw new UsageError(`清空不可恢复：请用 --confirm ${product} 再输入一遍产品 id`);
  const url = `${base}/api/games/${encodeURIComponent(game)}/items:clear`;
  const body = (await request(io, "POST", url, {}, { product_id: product, confirm })) as
    | { deleted: number }
    | undefined;
  if (body === undefined) return 1;
  io.out(`已清空 ${game}/${product} 的 ${body.deleted} 件`);
  return 0;
}

/** `dev new-game <id>`: repository files only, no api call. */
async function newGameCommand(args: readonly string[], io: Io): Promise<number> {
  const [id, ...extra] = args;
  if (id === undefined || extra.length > 0) throw new UsageError("用法：erp4 dev new-game <id>");
  try {
    const { files } = await newGame(io.repoRoot ?? REPO_ROOT, id);
    io.out(`已生成 games/${id}（${files.length} 个文件）。下一步：`);
    for (const step of nextSteps(id)) io.out(`  ${step}`);
    return 0;
  } catch (error) {
    if (!(error instanceof NewGameError)) throw error;
    io.err(error.message);
    return 1;
  }
}

async function seedCommand(base: string, args: readonly string[], options: boolean, io: Io): Promise<number> {
  const games = args;
  if (options) throw new UsageError("用法：erp4 dev seed [游戏]...");
  const unknown = games.filter((game) => SEEDS[game] === undefined);
  if (unknown.length > 0)
    throw new UsageError(`没有游戏「${unknown.join("、")}」的种子（有：${Object.keys(SEEDS).join("、")}）`);
  const client = httpSeedClient({ base, sleep: (ms) => new Promise((done) => setTimeout(done, ms)), log: io.out });
  for (const game of games.length > 0 ? games : Object.keys(SEEDS)) {
    io.out(`种子：${game}`);
    try {
      await (SEEDS[game] as (typeof SEEDS)[string])(client);
    } catch (error) {
      // An api refusal or a failed Job: reported as one line, the seed stops there.
      if (!(error instanceof Error)) throw error;
      io.err(`种子 ${game} 中止：${error.message}`);
      return 1;
    }
  }
  io.out("种子写入完成");
  return 0;
}

export async function run(argv: readonly string[], io: Io): Promise<number> {
  try {
    const { params, json, positional, values } = parseArgs(argv);
    const [command, ...rest] = positional;
    if (command === undefined || command === "help") {
      io.out(USAGE);
      return command === undefined ? 2 : 0;
    }
    if (command !== "openapi" && command !== "api" && command !== "dev") throw new UsageError(`未知命令「${command}」`);
    const [sub, ...subArgs] = rest;
    if (command !== "dev" || sub !== "clear-items") {
      if (values.size > 0) throw new UsageError(`${[...values.keys()].join("、")} 只用于 dev clear-items`);
    }
    if (command === "dev" && sub === "new-game") {
      if (params.length > 0 || json) throw new UsageError("用法：erp4 dev new-game <id>");
      return await newGameCommand(subArgs, io);
    }
    const base = apiUrl(io.env);
    if (command === "dev") {
      if (sub === "seed") return await seedCommand(base, subArgs, params.length > 0 || json, io);
      if (sub === "clear-items") {
        if (subArgs.length > 0 || params.length > 0 || json) throw new UsageError(CLEAR_USAGE);
        return await clearItems(base, values, io);
      }
      throw new UsageError("用法：erp4 dev seed [游戏]... | dev clear-items … | dev new-game <id>");
    }
    if (command === "openapi") {
      if (rest.length > 0 || params.length > 0 || json) throw new UsageError("openapi 不接受参数");
      const spec = await request(io, "GET", `${base}/api/openapi.json`);
      if (spec === undefined) return 1;
      io.out(JSON.stringify(spec, null, 2));
      return 0;
    }
    const [operationId, ...extra] = rest;
    if (operationId === undefined || extra.length > 0)
      throw new UsageError("用法：erp4 api <operationId> [--param 名=值]... [--json]");
    const spec = (await request(io, "GET", `${base}/api/openapi.json`)) as OpenApi | undefined;
    if (spec === undefined) return 1;
    const operation = findOperation(spec, operationId);
    const { url, headers } = buildRequest(base, operation, params);
    const body = await request(io, operation.method, url, headers);
    if (body === undefined) return 1;
    io.out(json ? JSON.stringify(body) : humanize(body));
    return 0;
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    io.err(error.message);
    return 2;
  }
}

if (import.meta.main) {
  process.exitCode = await run(process.argv.slice(2), {
    env: process.env,
    out: (text) => process.stdout.write(`${text}\n`),
    err: (text) => process.stderr.write(`${text}\n`),
  });
}
