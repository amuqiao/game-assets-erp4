// `erp4 openapi` 与 `erp4 api <operationId>`（ADR-0038 §3）：按合同调任意接口，参数与请求体都对照合同检查。
import type { components } from "@erp4/api-types";
import { apiUrl, type Call, type Command, flag, type Io, list, text, UsageError } from "./cli-types.ts";
import { download, request } from "./http.ts";

type OpenApi = components["schemas"]["OpenApiDocument"];

interface Parameter {
  readonly name: string;
  readonly in: "path" | "query" | "header" | "cookie";
  readonly required?: boolean;
}

interface Operation {
  readonly method: string;
  readonly path: string;
  readonly parameters: readonly Parameter[];
  /** 合同声明的请求体；没声明为 `undefined`。 */
  readonly requestBody: { readonly required: boolean; readonly mediaTypes: readonly string[] } | undefined;
}

const METHODS = ["get", "put", "post", "delete", "patch", "head", "options", "trace"] as const;

interface RawOperation {
  operationId?: string;
  parameters?: Parameter[];
  requestBody?: { required?: boolean; content?: Record<string, unknown> };
}

function findOperation(spec: OpenApi, operationId: string): Operation {
  const paths = (spec.paths ?? {}) as Record<string, Record<string, RawOperation>>;
  for (const [path, item] of Object.entries(paths))
    for (const method of METHODS) {
      const operation = item[method];
      if (operation?.operationId !== operationId) continue;
      const body = operation.requestBody;
      return {
        method: method.toUpperCase(),
        path,
        parameters: operation.parameters ?? [],
        requestBody:
          body === undefined
            ? undefined
            : { required: body.required === true, mediaTypes: Object.keys(body.content ?? {}) },
      };
    }
  throw new UsageError(`合同里没有 operationId「${operationId}」（erp4 openapi 可查看全部）`);
}

/** 写请求的 X-Client 由 CLI 自己带（http.ts），不让用户重复给。 */
const AUTOMATIC_HEADER = "x-client";

function buildRequest(base: string, operation: Operation, params: readonly string[]) {
  const query = new URLSearchParams();
  const headers: Record<string, string> = {};
  const given = new Set<string>();
  let path = operation.path;
  for (const pair of params) {
    const at = pair.indexOf("=");
    if (at <= 0) throw new UsageError("--param 需要 名=值");
    const name = pair.slice(0, at);
    const value = pair.slice(at + 1);
    // 头参数名大小写不敏感（HTTP 头本就如此），路径与查询参数区分大小写。
    const parameter =
      operation.parameters.find((p) => p.name === name) ??
      operation.parameters.find((p) => p.in === "header" && p.name.toLowerCase() === name.toLowerCase());
    if (parameter === undefined) throw new UsageError(`接口不接受参数「${name}」`);
    given.add(parameter.name);
    if (parameter.in === "path") path = path.replace(`{${parameter.name}}`, encodeURIComponent(value));
    else if (parameter.in === "query") query.append(parameter.name, value);
    else if (parameter.in === "header") headers[parameter.name] = value;
    else throw new UsageError(`不支持 ${parameter.in} 参数「${name}」`);
  }
  const missing = operation.parameters.filter(
    (p) => p.required && !given.has(p.name) && p.name.toLowerCase() !== AUTOMATIC_HEADER,
  );
  if (missing.length > 0) throw new UsageError(`缺少必填参数：${missing.map((p) => p.name).join("、")}`);
  return { url: `${base}${path}${query.size > 0 ? `?${query}` : ""}`, headers };
}

/** `--body` 的来源：`-` 读标准输入，`@路径` 读文件，其余是 JSON 文本；统一解析为 JSON。 */
async function readBody(io: Io, source: string): Promise<unknown> {
  let raw = source;
  if (source === "-") {
    raw = await io.readStdin();
  } else if (source.startsWith("@")) {
    const path = source.slice(1);
    try {
      raw = await io.readFile(path);
    } catch (error) {
      throw new UsageError(`读不到请求体文件「${path}」：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new UsageError(`--body 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`);
  }
}

/** 请求体对照合同：必填而缺、没声明而给、媒体类型不唯一，都是用法错误。 */
function bodyPlan(operation: Operation, given: boolean): { mediaType: string } | undefined {
  const declared = operation.requestBody;
  if (!given) {
    if (declared?.required) throw new UsageError("该接口必须带请求体：用 --body <JSON 文本 | @文件 | ->");
    return undefined;
  }
  if (declared === undefined) throw new UsageError("该接口没有声明请求体，不能带 --body");
  const [only, ...rest] = declared.mediaTypes;
  if (only === undefined || rest.length > 0)
    throw new UsageError(`合同为该接口声明了 ${declared.mediaTypes.length} 种请求体媒体类型，--body 无法选择`);
  return { mediaType: only };
}

/** 人读视图：分页结果显示成标量字段的表，其余是缩进 JSON。 */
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

/** 文本占的终端列数：CJK 与全角字符占两列。 */
const columnsOf = (value: string) => [...value].reduce((n, ch) => n + ((ch.codePointAt(0) ?? 0) >= 0x2e80 ? 2 : 1), 0);

const isScalar = (value: unknown) => value === null || ["string", "number", "boolean"].includes(typeof value);

export const openapiCommand: Command = {
  name: "openapi",
  usage: "openapi",
  summary: "打印 api 的 OpenAPI 合同（AI 助手借此发现接口）",
  options: {},
  async run(call: Call) {
    if (call.positionals.length > 0) throw new UsageError("openapi 不接受参数");
    const spec = await request(call.io, "GET", `${apiUrl(call.io.env)}/api/openapi.json`);
    if (spec === undefined) return 1;
    call.io.out(JSON.stringify(spec, null, 2));
    return 0;
  },
};

export const apiCommand: Command = {
  name: "api",
  usage: "api <operationId> [--param 名=值]... [--body <JSON 文本|@文件|->] [--out <文件>] [--json]",
  summary: "按合同调用任意接口",
  details: [
    "--param 名=值   路径、查询、头参数，可重复（数组参数重复给出）；头参数名大小写不敏感",
    "--body 请求体   JSON 文本、@文件 或 -（标准输入，须是管道）；Content-Type 取合同声明的媒体类型",
    "--json          机读输出（成功时只把结果 JSON 写到标准输出）",
    "--out 文件      只用于 GET：把响应字节原样写进文件（件原件、证据原图等二进制），如 getItemContent",
    "写请求自动带 X-Client: CLI；请求体与合同不符（必填缺失、没声明却给、媒体类型不唯一）以 2 退出。",
  ],
  options: {
    param: { type: "string", multiple: true },
    body: { type: "string" },
    json: { type: "boolean" },
    out: { type: "string" },
  },
  async run(call: Call) {
    const [operationId, ...extra] = call.positionals;
    if (operationId === undefined || extra.length > 0)
      throw new UsageError("用法：erp4 api <operationId> [--param 名=值]... [--body <JSON 文本|@文件|->] [--json]");
    const base = apiUrl(call.io.env);
    const source = text(call, "body");
    if (source === "-" && call.io.stdinIsTerminal)
      throw new UsageError("--body - 要从标准输入读取，但标准输入是终端；请用管道或 --body @文件");
    const spec = (await request(call.io, "GET", `${base}/api/openapi.json`)) as OpenApi | undefined;
    if (spec === undefined) return 1;
    const operation = findOperation(spec, operationId);
    const { url, headers } = buildRequest(base, operation, list(call, "param"));
    const out = text(call, "out");
    if (out !== undefined) {
      if (operation.method !== "GET" || source !== undefined) throw new UsageError("--out 只用于不带请求体的 GET 接口");
      const bytes = await download(call.io, url, headers);
      if (bytes === undefined) return 1;
      await call.io.writeFile(out, bytes);
      call.io.out(
        flag(call, "json")
          ? JSON.stringify({ file: out, bytes: bytes.length })
          : `已写入 ${out}（${bytes.length} 字节）`,
      );
      return 0;
    }
    const plan = bodyPlan(operation, source !== undefined);
    const body = plan === undefined || source === undefined ? undefined : await readBody(call.io, source);
    const answer = await request(call.io, operation.method, url, {
      headers,
      ...(plan === undefined ? {} : { body, contentType: plan.mediaType }),
    });
    if (answer === undefined) return 1;
    if (answer !== "") call.io.out(flag(call, "json") ? JSON.stringify(answer) : humanize(answer));
    return 0;
  },
};
