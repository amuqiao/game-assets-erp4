import { defineExporter } from "@erp4/sdk";
import { exportFormat } from "../../shared/formats.ts";
import { EXPORT_PROFILES, exportPack, RECEIVER_DIGEST } from "../index.ts";

/** 分配器与导出器声明。 */

/** 关卡交付包（B2-0010）：清单 + 每关发布文件 + 规则核对向量；校验一次列出全部问题。 */
/** 关卡交付包（B2-0013）：每个导出档案一个导出格式 `pixel-bus.<档案键>`，内容由档案决定。 */
export const levelExporters = EXPORT_PROFILES.map((profile) =>
  defineExporter({
    format: exportFormat(profile.key),
    album_kind: profile.key === "client" ? "LEVELS" : null,
    release: { version: RECEIVER_DIGEST, formats: EXPORT_PROFILES.map((p) => exportFormat(p.key)) },
    products: ["level"],
    title: profile.title,
    description: profile.description,
    export: (snapshot) => exportPack(snapshot, profile),
  }),
);

export { levelAllocator } from "../curve.ts";
