import { defineProduct, REPORT_MEDIA_TYPE } from "@erp4/sdk";
import { decodePng, PngError } from "@erp4/sdk/png";
import { hasPngTrace } from "@erp4/sdk/png/trace";
import { WORK_SIDE } from "../../shared/artwork/limits.ts";
import { USAGES } from "../usage.ts";

/** 外部画好的高清画作，导入后独立审核。采用只批准这张图，不自动批准关卡画作。`artwork` 的来源角色 `painting` 指向它。 */
export const sourceArtwork = defineProduct({
  id: "source_artwork",
  title: "画作",
  description: "自由生图或导入的原始画作，可独立审核与追溯。通过拼豆工作台或 CLI 加工成关卡画作。",
  review_required: true,
  review_tags: {
    approved: ["主体鲜明", "轮廓清晰", "层次分明", "配色协调", "构图完整", "适合规整"],
    rejected: ["主体难辨", "结构错误", "轮廓模糊", "配色不佳", "关键内容缺失", "细节过密"],
  },
  attributes: [
    {
      name: "usage",
      title: "用途",
      type: "ENUM",
      enum_values: Object.entries(USAGES).map(([value, title]) => ({ value, title })),
      required: false,
      source: "GIVEN",
      key: true,
      description: "正式制作、实验或竞品对照；未声明用途的原图不能直接用于正式制作",
    },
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
      constraints: { min: 1, max: WORK_SIDE },
      unit: "px",
      required: true,
      source: "MEASURED",
      key: true,
    },
    {
      name: "height",
      title: "高",
      type: "INTEGER",
      constraints: { min: 1, max: WORK_SIDE },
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
    { role: "style", production_only: true, title: "画风", product: "style", required: false },
    { role: "creative_card", title: "创意卡", product: "creative_card", required: false },
    {
      role: "derived_from_reference",
      production_only: true,
      title: "参考图",
      product: "reference_image",
      required: false,
      many: { min: 1, max: 2 },
      reference: true,
    },
  ],
  importable: true,
  validate_content(bytes) {
    try {
      decodePng(bytes, { max_dimension: WORK_SIDE });
      return hasPngTrace(bytes) ? ["请导入原始 PNG，已带来源的成品请用「导入关卡画作」"] : [];
    } catch (error) {
      if (error instanceof PngError) return [`不是可用的 PNG：${error.message}`];
      return [error instanceof Error ? error.message : "无效的来源记录"];
    }
  },
  measure_content(bytes) {
    const { width, height } = decodePng(bytes, { max_dimension: WORK_SIDE });
    return { width, height };
  },
  appearance: { icon: "PICTURE", color: "GEEKBLUE" },
});
