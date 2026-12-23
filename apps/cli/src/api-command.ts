// `erp4 openapi` 与 `erp4 api <operationId>`（ADR-0038 §3）：按合同调任意接口，参数与请求体都对照合同检查。
import type { components } from "@erp4/api-types";
import { apiUrl, type Call, type Command, flag, type Io, list, text, UsageError } from "./cli-types.ts";
import { deadline, timeoutSeconds } from "./deadline.ts";
import { CliFailure } from "./errors.ts";
import { download, httpFailure, request, call as send } from "./http.ts";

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
  readonly requestBody:
    | {
        readonly required: boolean;
        readonly mediaTypes: readonly string[];
        /** multipart 请求体的表单模式（已解开 `$ref`）：字段名 → 是否文件，与必填字段。 */
        readonly form: FormShape | undefined;
      }
    | undefined;
}

interface FormShape {
  readonly fields: ReadonlyMap<string, { readonly file: boolean }>;
  readonly required: readonly string[];
}

const MULTIPART = "multipart/form-data";

const METHODS = ["get", "put", "post", "delete", "patch", "head", "options", "trace"] as const;

interface RawOperation {
  operationId?: string;
  parameters?: Parameter[];
  requestBody?: { required?: boolean; content?: Record<string, { schema?: unknown }> };
}

interface SchemaNode {
  $ref?: string;
  properties?: Record<string, { format?: string; type?: string }>;
  required?: string[];
}

/** multipart 的表单模式：解开一层 `#/components/schemas/<名>` 引用；`format: binary` 的字段是文件。 */
function formShape(spec: OpenApi, schema: unknown): FormShape | undefined {
  let node = schema as SchemaNode | undefined;
  if (node?.$ref?.startsWith("#/components/schemas/"))
    node = ((spec.components ?? {}) as { schemas?: Record<string, SchemaNode> }).schemas?.[node.$ref.slice(21)];
  if (node?.properties === undefined) return undefined;
  return {
    fields: new Map(Object.entries(node.properties).map(([name, p]) => [name, { file: p.format === "binary" }])),
    required: node.required ?? [],
  };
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
            : {
                required: body.required === true,
                mediaTypes: Object.keys(body.content ?? {}),
                form: formShape(spec, body.content?.[MULTIPART]?.schema),
              },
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

/** 请求体对照合同：必填而缺、没声明而给、媒体类型不唯一、`--file` 用在非 multipart 接口，都是用法错误。 */
function bodyPlan(operation: Operation, given: boolean, files: boolean): { mediaType: string } | undefined {
  const declared = operation.requestBody;
  if (!given) {
    if (declared?.required)
      throw new UsageError("该接口必须带请求体：用 --body <JSON 文本 | @文件 | ->，文件用 --file 字段=路径");
    return undefined;
  }
  if (declared === undefined) throw new UsageError("该接口没有声明请求体，不能带 --body 或 --file");
  const [only, ...rest] = declared.mediaTypes;
  if (only === undefined || rest.length > 0)
    throw new UsageError(`合同为该接口声明了 ${declared.mediaTypes.length} 种请求体媒体类型，--body 无法选择`);
  if (files && only !== MULTIPART) throw new UsageError(`--file 只用于 ${MULTIPART} 接口，该接口的请求体是 ${only}`);
  return { mediaType: only };
}

/** 按文件扩展名定媒体类型（文件部分的 Content-Type 就是件的媒体类型）；认不出的要用 `;type=` 指明。 */
const EXTENSION_TYPES: Readonly<Record<string, string>> = {
  png: "image/png",
  glb: "model/gltf-binary",
  wav: "audio/wav",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  json: "application/json",
  txt: "text/plain",
};

function parseFile(spec: string): { field: string; path: string; mediaType: string } {
  const at = spec.indexOf("=");
  if (at <= 0) throw new UsageError("--file 需要 字段=路径");
  const field = spec.slice(0, at);
  const typed = /^(.*);type=([^;]+)$/.exec(spec.slice(at + 1));
  const path = typed?.[1] ?? spec.slice(at + 1);
  if (path === "") throw new UsageError(`--file ${field}= 缺少路径`);
  const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  const mediaType = typed?.[2] ?? EXTENSION_TYPES[extension];
  if (mediaType === undefined)
    throw new UsageError(
      `认不出「${path}」的媒体类型：在路径后加 ;type=<媒体类型>（如 --file ${field}=${path};type=audio/wav）`,
    );
  return { field, path, mediaType };
}

/**
 * multipart 请求体：`--body`（JSON 对象）的每个字段是一个文本部分（对象与数组写成 JSON 文本），按对象里的顺序排在前面
 * （导入的 `metadata` 须在文件之前）；`--file 字段=路径` 是文件部分，按给出的顺序排在后面。字段名与必填都对照合同。
 */
async function buildForm(io: Io, shape: FormShape | undefined, body: unknown, files: readonly string[]) {
  if (shape === undefined) throw new UsageError("合同没有给出该 multipart 请求体的字段，无法检查");
  const form = new FormData();
  const given = new Set<string>();
  if (body !== undefined) {
    if (typeof body !== "object" || body === null || Array.isArray(body))
      throw new UsageError("multipart 接口的 --body 必须是 JSON 对象（每个字段一个文本部分）");
    for (const [name, value] of Object.entries(body)) {
      const field = shape.fields.get(name);
      if (field === undefined) throw new UsageError(`接口不接受表单字段「${name}」`);
      if (field.file) throw new UsageError(`表单字段「${name}」是文件：用 --file ${name}=<路径>`);
      given.add(name);
      form.append(name, typeof value === "string" ? value : JSON.stringify(value));
    }
  }
  for (const spec of files) {
    const { field, path, mediaType } = parseFile(spec);
    const declared = shape.fields.get(field);
    if (declared === undefined) throw new UsageError(`接口不接受表单字段「${field}」`);
    if (!declared.file) throw new UsageError(`表单字段「${field}」不是文件：放进 --body`);
    if (given.has(field)) throw new UsageError(`表单字段「${field}」给了不止一次`);
    given.add(field);
    let bytes: Uint8Array;
    try {
      bytes = await io.readBytes(path);
    } catch (error) {
      throw new UsageError(`读不到文件「${path}」：${error instanceof Error ? error.message : String(error)}`);
    }
    form.append(
      field,
      new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mediaType }),
      path.slice(path.lastIndexOf("/") + 1),
    );
  }
  const missing = shape.required.filter((name) => !given.has(name));
  if (missing.length > 0) throw new UsageError(`缺少必填表单字段：${missing.join("、")}`);
  return form;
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
    const spec = await request("GET", `${apiUrl(call.io.env)}/api/openapi.json`);

    call.io.out(JSON.stringify(spec, null, 2));
    return 0;
  },
};

export const apiCommand: Command = {
  name: "api",
  usage:
    "api <operationId> [--param 名=值]... [--body <JSON 文本|@文件|->] [--file 字段=路径[;type=媒体类型]]... [--out <文件>] [--json] [--with-etag] [--timeout 秒]",
  summary: "按合同调用任意接口",
  details: [
    "--with-etag     读取 JSON 资源时，返回 {etag, body}，保留引号供 If-Match 使用",
    "--param 名=值   路径、查询、头参数，可重复（数组参数重复给出）；头参数名大小写不敏感",
    "--body 请求体   JSON 文本、@文件 或 -（标准输入，须是管道）；Content-Type 取合同声明的媒体类型",
    "--json          成功 stdout 一个 JSON，失败 stderr 一个结构化错误",
    "--timeout 秒    整次调用的总期限，覆盖合同发现、上传、下载和响应读体（默认 60 秒）",
    "--file 字段=路径 multipart 接口的文件部分，可重复；媒体类型按扩展名（png、wav、mp3、ogg、json、txt），认不出用 ;type= 指明；--body 的各字段排在前面成文本部分（导入的 metadata 须在文件之前）",
    "--out 文件      只用于 GET：把响应字节原样写进文件（件原件、证据原图等二进制），如 getItemContent",
    "写请求自动带 X-Client: CLI；请求体与合同不符（必填缺失、没声明却给、媒体类型不唯一）以 2 退出。",
  ],
  options: {
    param: { type: "string", multiple: true },
    body: { type: "string" },
    file: { type: "string", multiple: true },
    json: { type: "boolean" },
    out: { type: "string" },
    "with-etag": { type: "boolean" },
    timeout: { type: "string" },
  },
  async run(call: Call) {
    const scope = deadline(timeoutSeconds(text(call, "timeout"), 60));
    try {
      return await runApi(call, scope.signal);
    } finally {
      scope.dispose();
    }
  },
};

async function runApi(call: Call, signal: AbortSignal) {
  const [operationId, ...extra] = call.positionals;
  if (operationId === undefined || extra.length > 0)
    throw new UsageError(
      "用法：erp4 api <operationId> [--param 名=值]... [--body <JSON 文本|@文件|->] [--file 字段=路径]... [--json]",
    );
  const base = apiUrl(call.io.env);
  const source = text(call, "body");
  if (source === "-" && call.io.stdinIsTerminal)
    throw new UsageError("--body - 要从标准输入读取，但标准输入是终端；请用管道或 --body @文件");
  const spec = (await request("GET", `${base}/api/openapi.json`, { signal })) as OpenApi;

  const operation = findOperation(spec, operationId);
  const { url, headers } = buildRequest(base, operation, list(call, "param"));
  const out = text(call, "out");
  if (flag(call, "with-etag")) {
    if (operation.method !== "GET" || out !== undefined || source !== undefined || list(call, "file").length > 0)
      throw new UsageError("--with-etag 仅支持不带 --out 的 GET 请求");
    const response = await send(operation.method, url, { headers, signal });
    if (!response.ok) {
      throw httpFailure(response, operation.method);
    }
    if (!response.etag) {
      throw new CliFailure("该接口没有返回 ETag", {
        code: "ETAG_MISSING",
        title: "该接口没有返回 ETag",
        request_id: response.request_id,
        retryable: false,
        issues: [],
        next_action: "inspect_failure",
      });
    }
    call.io.out(JSON.stringify({ etag: response.etag, body: response.body }));
    return 0;
  }
  if (out !== undefined) {
    if (operation.method !== "GET" || source !== undefined || list(call, "file").length > 0)
      throw new UsageError("--out 只用于不带请求体的 GET 接口");
    const bytes = await download(url, headers, signal);

    try {
      await call.io.writeFile(out, bytes);
    } catch (error) {
      throw new CliFailure(`无法写入「${out}」：${error instanceof Error ? error.message : String(error)}`, {
        code: "OUTPUT_WRITE_FAILED",
        title: "无法写入下载文件",
        request_id: null,
        retryable: false,
        issues: [],
        next_action: "inspect_failure",
      });
    }
    call.io.out(
      flag(call, "json") ? JSON.stringify({ file: out, bytes: bytes.length }) : `已写入 ${out}（${bytes.length} 字节）`,
    );
    return 0;
  }
  const files = list(call, "file");
  const plan = bodyPlan(operation, source !== undefined || files.length > 0, files.length > 0);
  const body = plan === undefined || source === undefined ? undefined : await readBody(call.io, source);
  const form =
    plan?.mediaType === MULTIPART ? await buildForm(call.io, operation.requestBody?.form, body, files) : undefined;
  const answer = await request(operation.method, url, {
    headers,
    signal,
    ...(plan === undefined ? {} : form === undefined ? { body, contentType: plan.mediaType } : { form }),
  });

  if (flag(call, "json")) call.io.out(JSON.stringify(answer === "" ? null : answer));
  else if (answer !== "") call.io.out(humanize(answer));
  return 0;
}
