import { curveAllocator, defineExporter } from "@erp4/sdk";
import { exportFormat } from "../../shared/formats.ts";
import { EXPORT_PROFILES, exportPack, levelCurve } from "../index.ts";

/** 分配器与导出器声明。 */

export const levelCurveAllocator = curveAllocator({
  id: "level_curve",
  title: "难度曲线",
  description: "册里第 k 关取为曲线第 k 行做的关卡（达标优先、再推荐、再最新），不重复用件；缺货留空并写明是哪一行",
  curve: levelCurve,
  default: true,
});

/** 关卡交付包（B2-0010）：清单 + 每关发布文件 + 规则核对向量；校验一次列出全部问题。 */
/** 关卡交付包（B2-0013）：每个导出档案一个导出格式 `pixel-bus.<档案键>`，内容由档案决定。 */
export const levelExporters = EXPORT_PROFILES.map((profile) =>
  defineExporter({
    format: exportFormat(profile.key),
    album_kind: profile.key === "client" ? "LEVELS" : null,
    release: { version: "1", formats: EXPORT_PROFILES.map((p) => exportFormat(p.key)) },
    products: ["level"],
    title: profile.title,
    description: profile.description,
    export: (snapshot) => exportPack(snapshot, profile),
  }),
);
