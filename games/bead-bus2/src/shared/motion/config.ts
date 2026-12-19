// 程序动效原件只选已内置的模板与参数；两端共用此数据合同，不执行原件里的任何内容。
import { validInk } from "./cat-v1.ts";
import { isMotionTemplate, type MotionTemplate, motionTemplates } from "./manifest.ts";

export const MOTION_MAX_BYTES = 4096;

export interface MotionConfig {
  readonly format: "bead-bus2.motion@1";
  readonly use: "departure";
  readonly template: MotionTemplate;
  readonly version: 1;
  readonly source_sha256: string;
  readonly params: { readonly ink: string };
}

export function motionConfig(template: MotionTemplate, ink = "#ffffff"): MotionConfig {
  return Object.freeze({
    format: "bead-bus2.motion@1",
    use: "departure",
    template,
    version: 1,
    source_sha256: motionTemplates[template].sha,
    params: Object.freeze({ ink }),
  });
}

export const defaultMotion = motionConfig("cat_pixel");

/** 仅表示原件输入错误；调用方可转换成平台的内容问题，不掩盖程序异常。 */
export class MotionConfigError extends Error {}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function object(value: unknown, keys: readonly string[], path: string): Record<string, unknown> {
  if (!isObject(value)) throw new MotionConfigError(`${path} must be an object`);
  const present = Object.keys(value);
  if (present.length !== keys.length || present.some((key) => !keys.includes(key)))
    throw new MotionConfigError(`${path} requires exactly: ${keys.join(", ")}`);
  return value;
}

export function readMotion(bytes: Uint8Array): MotionConfig {
  if (bytes.byteLength > MOTION_MAX_BYTES) throw new MotionConfigError("Motion exceeds 4096 bytes");
  let text: string;
  try {
    // shared 不依赖 DOM/Node 的 TextDecoder。输入有严格的小字节上限，标准 URI 解码同时严格检查 UTF-8。
    text = decodeURIComponent(Array.from(bytes, (byte) => `%${byte.toString(16).padStart(2, "0")}`).join(""));
  } catch {
    throw new MotionConfigError("Motion must be UTF-8 JSON");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new MotionConfigError("Motion must be valid JSON");
  }
  const value = object(parsed, ["format", "use", "template", "version", "source_sha256", "params"], "motion");
  if (value.format !== "bead-bus2.motion@1") throw new MotionConfigError("Unknown motion format");
  if (value.use !== "departure") throw new MotionConfigError("Unsupported motion use");
  if (!isMotionTemplate(value.template) || value.version !== 1)
    throw new MotionConfigError("Unknown motion template/version");
  if (value.source_sha256 !== motionTemplates[value.template].sha)
    throw new MotionConfigError("Motion source_sha256 mismatch");
  const params = object(value.params, ["ink"], "motion.params");
  if (!validInk(params.ink)) throw new MotionConfigError("Motion ink must be #rrggbb");
  return motionConfig(value.template, params.ink);
}
