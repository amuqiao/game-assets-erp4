import { defineProduct, REPORT_MEDIA_TYPE } from "@erp4/sdk";
import { hasPngTrace } from "@erp4/sdk/png/trace";
import { measureReferenceImage, validateReferenceImage } from "../style/content.ts";

/** 可重复用于不同取景与规整实验的原画。采用仅批准原图，不自动批准任何衍生关卡画作。 */
export const sourceArtwork = defineProduct({
  id: "source_artwork",
  title: "画作",
  description: "生成或导入的原画，可审核、复用与追溯。经过 bead-engine 处理后另行验收为关卡画作。",
  review_required: true,
  review_tags: {
    approved: ["主体鲜明", "轮廓清晰", "层次分明", "配色协调", "构图完整", "适合规整"],
    rejected: ["主体难辨", "结构错误", "轮廓模糊", "配色不佳", "关键内容缺失", "细节过密"],
  },
  attributes: [
    {
      name: "name",
      title: "名称",
      type: "STRING",
      constraints: { min_length: 1, max_length: 60 },
      required: true,
      source: "GIVEN",
    },
    {
      name: "width",
      title: "宽",
      type: "INTEGER",
      constraints: { min: 1, max: 2048 },
      unit: "px",
      required: true,
      source: "MEASURED",
      key: true,
    },
    {
      name: "height",
      title: "高",
      type: "INTEGER",
      constraints: { min: 1, max: 2048 },
      unit: "px",
      required: true,
      source: "MEASURED",
      key: true,
    },
  ],
  title_attribute: "name",
  summary_attributes: ["width", "height"],
  media: { content: ["image/png"], report: [REPORT_MEDIA_TYPE] },
  sources: [
    { role: "style", title: "画风", product: "style", required: false },
    { role: "creative_card", title: "创意卡", product: "creative_card", required: false },
    {
      role: "derived_from_reference",
      title: "参考图",
      product: "reference_image",
      required: false,
      many: { min: 1, max: 2 },
      reference: true,
    },
  ],
  importable: true,
  validate_content(bytes) {
    const problems = validateReferenceImage(bytes);
    if (problems.length) return problems;
    try {
      return hasPngTrace(bytes) ? ["请导入原始 PNG，已带来源的成品请用导入拼豆成品"] : [];
    } catch (error) {
      return [error instanceof Error ? error.message : "无效的来源记录"];
    }
  },
  measure_content: measureReferenceImage,
  appearance: { icon: "PICTURE", color: "GEEKBLUE" },
});
