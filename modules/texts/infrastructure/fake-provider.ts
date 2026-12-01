// 假供应商 `fake-schema`（ADR-0019 §11）：免费、确定性，同请求同字节。
// - `TEXT`：`fake:<sha256(messages) 前 16 位>`；
// - `JSON`：按请求的 JSON Schema 造一个合法实例——对象取全部属性；数组取 `minItems` 个元素；`enum` 取第
//   `(h + k) mod |enum|` 个（`h` 由请求摘要派生，`k` 为所在数组里的元素序号，对象沿用所在元素的 `k`，同一数组内对象
//   元素的同名 enum 字段因此尽量互不相同）；字符串取 `<属性名>-<8 位十六进制>`（有 `pattern` → TEXT_PARAM_UNSUPPORTED）；
//   数字取 `minimum` 或 0；`anyOf` 取第一支；`$ref` 只认本文档的 `#/$defs/…` 与 `#/definitions/…`。
//   实施偏差：字符串的 8 位取自「请求摘要 + 该值在实例里的 JSON 指针」的摘要，而不是同一个 `h`，否则同名字符串
//   （如每个物体的 `name`）全都相同，调用方「名字不重复」一类校验永远不过。
// - `usage`：输入、输出按字符数 ÷ 4（向上取整）造数，缓存与推理为 0。
// 测试经 `script` 按请求编排结果（拒绝、不可用、不可用的输出、等待），`made` 是假供应商自己会给的结果。
import { createHash } from "node:crypto";
import { AppError } from "@erp4/platform";
import type { TextOutcome, TextProviderAdapter, TextRequest, TextUsage } from "../application/ports.ts";

export interface FakeTextOptions {
  /** Decides a request's outcome (and may wait first); `made()` is what fake-schema answers by itself. */
  readonly script?: (request: TextRequest, made: () => TextOutcome, signal: AbortSignal) => Promise<TextOutcome>;
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Schema = Readonly<Record<string, unknown>>;

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

const isSchema = (value: unknown): value is Schema =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function resolve(root: Schema, schema: Schema): Schema {
  const ref = schema.$ref;
  if (typeof ref !== "string") return schema;
  const match = /^#\/(\$defs|definitions)\/([^/]+)$/.exec(ref);
  const defs = match === null ? undefined : root[match[1] as string];
  const target = isSchema(defs) ? defs[match?.[2] as string] : undefined;
  if (!isSchema(target)) throw new AppError("TEXT_PARAM_UNSUPPORTED", { detail: `fake-schema 解析不了 $ref ${ref}` });
  return resolve(root, target);
}

/** The schema's type (the first one of a list). */
function typeOf(schema: Schema): string | undefined {
  const type = schema.type;
  if (Array.isArray(type)) return typeof type[0] === "string" ? type[0] : undefined;
  return typeof type === "string" ? type : undefined;
}

/** A valid instance of `schema` (the rules above). */
export function fakeInstance(root: Schema, digest: string): Json {
  const h = Number.parseInt(digest.slice(0, 8), 16);
  const make = (raw: Schema, pointer: string, name: string, k: number): Json => {
    const schema = resolve(root, raw);
    if (Array.isArray(schema.anyOf) && isSchema(schema.anyOf[0])) return make(schema.anyOf[0], pointer, name, k);
    if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[(h + k) % schema.enum.length] as Json;
    if ("const" in schema) return schema.const as Json;
    switch (typeOf(schema)) {
      case "object": {
        const properties = isSchema(schema.properties) ? schema.properties : {};
        const out: Record<string, Json> = {};
        for (const [key, value] of Object.entries(properties))
          if (isSchema(value)) out[key] = make(value, `${pointer}/${key}`, key, k);
        return out;
      }
      case "array": {
        const count = typeof schema.minItems === "number" ? schema.minItems : 0;
        const items = isSchema(schema.items) ? schema.items : {};
        return Array.from({ length: count }, (_, i) => make(items, `${pointer}/${i}`, name, i));
      }
      case "string":
        if (schema.pattern !== undefined)
          throw new AppError("TEXT_PARAM_UNSUPPORTED", { detail: `fake-schema 不能按 pattern 造字符串（${pointer}）` });
        return `${name}-${sha256(`${digest}${pointer}`).slice(0, 8)}`;
      case "number":
      case "integer":
        return typeof schema.minimum === "number" ? schema.minimum : 0;
      case "boolean":
        return false;
      case "null":
        return null;
      default:
        throw new AppError("TEXT_PARAM_UNSUPPORTED", { detail: `fake-schema 不认识 ${pointer || "根"} 的 schema` });
    }
  };
  return make(root, "", "value", 0);
}

const charTokens = (chars: number) => Math.ceil(chars / 4);

/** What fake-schema answers for a request (deterministic). */
export function fakeOutcome(request: TextRequest): TextOutcome {
  const messages = JSON.stringify(request.messages);
  const text =
    request.output.kind === "TEXT"
      ? `fake:${sha256(messages).slice(0, 16)}`
      : JSON.stringify(fakeInstance(request.output.schema, sha256(JSON.stringify([request.messages, request.output]))));
  const usage: TextUsage = {
    input_tokens: charTokens(request.messages.reduce((n, m) => n + m.content.length, 0)),
    cached_input_tokens: 0,
    output_tokens: charTokens(text.length),
    reasoning_tokens: 0,
  };
  return { kind: "COMPLETED", text, usage };
}

export function createFakeTextProvider(options: FakeTextOptions = {}): TextProviderAdapter {
  return {
    async generate(request, signal) {
      if (options.script === undefined) return fakeOutcome(request);
      return options.script(request, () => fakeOutcome(request), signal);
    },
  };
}
