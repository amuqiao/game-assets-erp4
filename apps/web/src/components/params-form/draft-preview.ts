import type { RJSFSchema } from "@rjsf/utils";
import { customizeValidator } from "@rjsf/validator-ajv8";
import Ajv2020 from "ajv/dist/2020.js";
import { asSchema } from "./schema-ui.ts";

export interface DraftPreviewDeclaration {
  readonly player: string;
  readonly delivery?: RJSFSchema;
  readonly fields: readonly string[];
}

/** 只读取根属性上的一份预览声明，避免从表单推断游戏功能。 */
export function draftPreviewOf(schema: RJSFSchema): DraftPreviewDeclaration | null {
  const declarations = Object.values(schema.properties ?? {}).flatMap((value) => {
    const marker = asSchema(value)?.["x-draft-preview"];
    return marker === undefined ? [] : [asSchema(marker)];
  });
  if (declarations.length === 0) return null;
  const marker = declarations[0];
  if (
    declarations.length !== 1 ||
    !marker ||
    typeof marker.player !== "string" ||
    !/^[a-z][a-z0-9_]{0,63}$/.test(marker.player) ||
    !Array.isArray(marker.fields) ||
    marker.fields.length === 0 ||
    marker.fields.length > 8 ||
    marker.fields.some(
      (key) =>
        typeof key !== "string" || !/^[a-z][a-z0-9_]{0,63}$/.test(key) || !Object.hasOwn(schema.properties ?? {}, key),
    ) ||
    new Set(marker.fields).size !== marker.fields.length
  )
    throw new Error("生产预览声明无效，请检查任务参数合同");
  const delivery = asSchema(marker.delivery);
  if (marker.delivery !== undefined && !delivery) throw Error("生产预览交付条件无效");
  return { player: marker.player, fields: marker.fields as string[], ...(delivery ? { delivery } : {}) };
}

const validator = customizeValidator({ AjvClass: Ajv2020 });

/** URL 仅包含合同明确允许且校验通过的短字符串与有限数值。 */
export function draftPayload(
  schema: RJSFSchema,
  fields: readonly string[],
  params: Record<string, unknown>,
): string | null {
  const selected: Record<string, unknown> = {};
  const properties: Record<string, RJSFSchema> = {};
  for (const key of fields) {
    const value = params[key];
    const field = asSchema(schema.properties?.[key]);
    if (
      !field ||
      !((typeof value === "string" && value.length <= 120) || (typeof value === "number" && Number.isFinite(value)))
    )
      return null;
    properties[key] = field;
    selected[key] = value;
  }
  const check: RJSFSchema = { type: "object", properties, required: [...fields], additionalProperties: false };
  if (validator.validateFormData(selected, check).errors.length > 0) return null;
  return JSON.stringify(selected);
}

/** 仅对已经校验并投影的参数做提示。正式资格由服务端交付检查决定。 */
export function matchesDelivery(schema: RJSFSchema, payload: string) {
  return validator.validateFormData(JSON.parse(payload), schema).errors.length === 0;
}

export function draftUrl(gameId: string, entry: string, payload: string): string {
  if (!/^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.html$/.test(entry)) throw new Error("生产预览入口无效，请检查试玩器声明");
  return `/players/${encodeURIComponent(gameId)}/${entry}#draft=${encodeURIComponent(payload)}`;
}
