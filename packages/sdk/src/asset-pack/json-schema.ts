// 素材包的 JSON Schema（draft 2020-12）：由 `schema.ts` 的 zod 定义生成，提交为 `packages/sdk/schema/asset-pack-1.schema.json`，
// 有漂移测试（ADR-0044 §7）。`$id` 带 major：1.x 的所有 minor 共用同一份。
import { z } from "zod";
import { ASSET_PACK_MAJOR, AssetPackSchema } from "./schema.ts";

export const ASSET_PACK_SCHEMA_ID = `urn:erp4:schema:asset-pack:${ASSET_PACK_MAJOR}`;
/** 仓库里的相对位置（相对 `packages/sdk`）。 */
export const ASSET_PACK_SCHEMA_FILE = `schema/asset-pack-${ASSET_PACK_MAJOR}.schema.json`;

/** 生成的 JSON Schema 对象。 */
export function assetPackJsonSchema(): Record<string, unknown> {
  const generated = z.toJSONSchema(AssetPackSchema, { target: "draft-2020-12", io: "input", unrepresentable: "throw" });
  const { $schema, ...rest } = generated as Record<string, unknown>;
  return { $schema, $id: ASSET_PACK_SCHEMA_ID, ...rest };
}

/** 提交的文件内容：两空格缩进、末尾换行。 */
export function assetPackJsonSchemaText(): string {
  return `${JSON.stringify(assetPackJsonSchema(), null, 2)}\n`;
}
