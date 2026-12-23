// 程序动效原件只选已内置的模板与参数；两端共用此数据合同，不执行原件里的任何内容。
import { MOTION_FORMAT } from "../formats.ts";
import { validInk } from "./cat-v1.ts";
import { isMotionTemplate, type MotionTemplate, motionTemplates, tunedHashes } from "./manifest.ts";

export const MOTION_MAX_BYTES = 4096;

export const tuningLimits = {
  stroke: { min: 70, max: 140 },
  speed: { min: 50, max: 200 },
  amplitude: { min: 50, max: 130 },
} as const;
export type Tuning = { readonly [K in keyof typeof tuningLimits]: number };
export const standardTuning = { stroke: 100, speed: 100, amplitude: 100 } as const;
export type MotionConfig = {
  readonly format: typeof MOTION_FORMAT;
  readonly use: "departure";
  readonly template: MotionTemplate;
  readonly source_sha256: string;
} & (
  | { readonly version: 1; readonly params: { readonly ink: string } }
  | { readonly version: 2; readonly params: Tuning & { readonly ink: string } }
);

function percent(name: keyof Tuning, value: unknown) {
  const { min, max } = tuningLimits[name];
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max || value % 5 !== 0)
    throw new MotionConfigError(`Invalid motion percentage: ${name}`);
  return value;
}

export function motionConfig(template: MotionTemplate, ink = "#ffffff", tuning: Tuning = standardTuning): MotionConfig {
  if (!isMotionTemplate(template) || !validInk(ink)) throw new MotionConfigError("Invalid motion template or ink");
  const { stroke, speed, amplitude } = object(tuning, ["stroke", "speed", "amplitude"], "tuning");
  const base = { format: MOTION_FORMAT, use: "departure", template } as const;
  if (stroke === 100 && speed === 100 && amplitude === 100)
    return Object.freeze({
      ...base,
      version: 1 as const,
      source_sha256: motionTemplates[template].sha,
      params: Object.freeze({ ink }),
    });
  const params = {
    ink,
    stroke: percent("stroke", stroke),
    speed: percent("speed", speed),
    amplitude: percent("amplitude", amplitude),
  };
  return Object.freeze({
    ...base,
    version: 2 as const,
    source_sha256: tunedHashes[template],
    params: Object.freeze(params),
  });
}

export function draftMotion(input: unknown): MotionConfig {
  const v = object(input, ["template", "ink", "stroke", "speed", "amplitude"], "draft");
  if (!isMotionTemplate(v.template) || !validInk(v.ink)) throw new MotionConfigError("Invalid draft template or ink");
  return motionConfig(v.template, v.ink, {
    stroke: percent("stroke", v.stroke),
    speed: percent("speed", v.speed),
    amplitude: percent("amplitude", v.amplitude),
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
  if (value.format !== MOTION_FORMAT) throw new MotionConfigError("Unknown motion format");
  if (value.use !== "departure") throw new MotionConfigError("Unsupported motion use");
  if (!isMotionTemplate(value.template) || (value.version !== 1 && value.version !== 2))
    throw new MotionConfigError("Unknown motion template/version");
  const params = object(
    value.params,
    value.version === 1 ? ["ink"] : ["ink", "stroke", "speed", "amplitude"],
    "motion.params",
  );
  if (!validInk(params.ink)) throw new MotionConfigError("Motion ink must be #rrggbb");
  const config =
    value.version === 1
      ? motionConfig(value.template, params.ink)
      : draftMotion({ ...params, template: value.template });
  if (value.version !== config.version || value.source_sha256 !== config.source_sha256)
    throw new MotionConfigError("Motion source_sha256 mismatch");
  return config;
}
