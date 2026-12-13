// 音频生成表单按模型能力显示可填项（ADR-0042 §7，ADR-0040 V3 的 `models`）：所选模型（参数里的 `model`，没填就是该类型的
// 默认模型）不支持的参数不显示；已填了的不会被悄悄丢掉，由表单列出请用户清除，不清除提交就被服务端拒绝。纯函数，不碰网络。
import type { components } from "@erp4/api-types";
import type { RJSFSchema } from "@rjsf/utils";

type Capabilities = components["schemas"]["AudioModelCapabilities"];
type AudioSettings = components["schemas"]["AudioSettings"];
type AudioModelInfo = components["schemas"]["AudioModelInfo"];

/** 平台的音频生成 Job 类型：游戏的生成 Job 把它列在 `child_types` 里。 */
export const AUDIO_GENERATE_TYPE = "audio.generate";

/** 每个可选参数要模型有什么能力才能填（与服务端的能力核对同一口径）。 */
const NEEDS: Readonly<Record<string, (c: Capabilities) => boolean>> = {
  duration_ms: (c) => c.max_duration_ms !== null,
  image_references: (c) => c.max_image_references > 0,
  lyrics: (c) => c.lyrics,
  instrumental: (c) => c.lyrics,
  vocals: (c) => c.lyrics,
  sections: (c) => c.sections,
  bpm: (c) => c.tempo_and_key,
  musical_key: (c) => c.tempo_and_key,
  style: (c) => c.style,
  speakers: (c) => c.max_speakers > 0,
  language: (c) => c.max_speakers > 0,
  output_format: (c) => c.output_formats.length > 0,
};

/** 这个模型不能填的参数名。 */
export const unsupportedParams = (capabilities: Capabilities): string[] =>
  Object.entries(NEEDS)
    .filter(([, can]) => !can(capabilities))
    .map(([name]) => name);

/** 本次要用的模型：参数里的 `model`，没填就是该类型的默认模型；类型没设供应商、或模型不在字典里为 undefined。 */
export function modelOf(
  settings: AudioSettings,
  params: Readonly<Record<string, unknown>>,
): AudioModelInfo | undefined {
  const type = typeof params.type === "string" ? params.type.toLowerCase() : undefined;
  if (type !== "sfx" && type !== "music" && type !== "voice") return undefined;
  const id = typeof params.model === "string" && params.model !== "" ? params.model : settings[type].default_model;
  return settings.models.find((m) => m.id === id);
}

/** 去掉这些属性后的参数 schema（`required` 里的也去掉）。 */
export function withoutProperties(schema: RJSFSchema, names: readonly string[]): RJSFSchema {
  if (names.length === 0 || schema.properties === undefined) return schema;
  return {
    ...schema,
    properties: Object.fromEntries(Object.entries(schema.properties).filter(([key]) => !names.includes(key))),
    ...(schema.required === undefined ? {} : { required: schema.required.filter((key) => !names.includes(key)) }),
  };
}

/** 参数里仍然填着、但模型不支持的项。 */
export const filledUnsupported = (params: Readonly<Record<string, unknown>>, names: readonly string[]): string[] =>
  names.filter((name) => {
    const value = params[name];
    return value !== undefined && value !== null && value !== "" && !(Array.isArray(value) && value.length === 0);
  });
