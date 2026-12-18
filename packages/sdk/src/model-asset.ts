// 三维原稿作为普通件管理。执行、预览与交付由后续独立工序处理。
import type { AttributeDeclaration } from "./attributes.ts";
import { GLB_MAX_BYTES, GlbError, inspectGlb } from "./glb.ts";
import { defineProduct } from "./products.ts";

const given = (name: string, title: string, max: number): AttributeDeclaration => ({
  name,
  title,
  type: "STRING",
  source: "GIVEN",
  required: true,
  constraints: { min_length: 1, max_length: max },
  key: name === "name",
});
const measured = (name: string, title: string): AttributeDeclaration => ({
  name,
  title,
  type: "INTEGER",
  source: "MEASURED",
  required: true,
  constraints: { min: 0 },
});

export const modelAsset = defineProduct({
  id: "model_asset",
  title: "三维模型",
  description: "内嵌资源的 GLB 原稿。静态准入通过不保证材质与场景可渲染。",
  attributes: [
    given("name", "名称", 120),
    given("origin", "来源", 1000),
    given("license", "许可", 1000),
    measured("mesh_count", "网格数"),
    measured("material_count", "材质数"),
    measured("primitive_count", "图元数"),
  ],
  title_attribute: "name",
  summary_attributes: ["mesh_count", "material_count", "primitive_count"],
  media: { content: ["model/gltf-binary"], max_bytes: GLB_MAX_BYTES },
  importable: true,
  validate_content: (bytes, attributes) => {
    if (
      ["name", "origin", "license"].some((field) => {
        const value = attributes[field];
        return typeof value !== "string" || value.trim() === "";
      })
    )
      return ["模型名称、来源和许可不能为空"];
    try {
      inspectGlb(bytes);
      return [];
    } catch (error) {
      if (error instanceof GlbError) return [error.message];
      throw error;
    }
  },
  measure_content: inspectGlb,
});
