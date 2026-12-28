// 预览只投影交付条件，不把当前册的资格固化到素材属性。
import { type MotionConfig, motionConfig, standardTuning, tuningLimits } from "../../shared/motion/config.ts";
import { isMotionTemplate, motionTemplates } from "../../shared/motion/manifest.ts";
import contract from "../export/contract.json" with { type: "json" };
import { proceduralMotion } from "./product.ts";

const slots = contract.slots
  .filter((s) => s.product_id === proceduralMotion.id)
  .map((slot) => {
    const check = proceduralMotion.delivery_check?.({
      slot_id: slot.name,
      name: slot.name,
      target: slot.target ?? slot.name,
      variant: 1,
      part: null,
      spec: slot.spec,
    });
    if (!check) throw Error("Missing motion delivery check");
    return { name: slot.name, check };
  });

export function motionDelivery(config: MotionConfig) {
  const bytes = new TextEncoder().encode(JSON.stringify(config));
  return {
    version: config.version,
    slots: slots
      .filter(({ check }) => check(bytes, { production_usage: "production" }).length === 0)
      .map((s) => s.name),
  };
}

const preview = {
  template: { type: "string" },
  ink: { type: "string" },
  stroke: { type: "integer" },
  speed: { type: "integer" },
  amplitude: { type: "integer" },
};
export const previewFields = Object.keys(preview);
const projection = { type: "object", additionalProperties: false, required: previewFields };
const standard = {
  ...projection,
  properties: { ...preview, ...Object.fromEntries(Object.entries(standardTuning).map(([k, v]) => [k, { const: v }])) },
};
// 同一画法目前有原稿、调参两个版本，颜色不参与版本选择。
const rules = [];
export const templateChoices: Record<string, string> = {};
for (const [key, { title }] of Object.entries(motionTemplates)) {
  if (!isMotionTemplate(key)) throw Error("Unknown motion template");
  const original = motionDelivery(motionConfig(key)).slots.length > 0;
  const tuned =
    motionDelivery(motionConfig(key, "#ffffff", { ...standardTuning, speed: tuningLimits.speed.max })).slots.length > 0;
  templateChoices[key] =
    title + " · " + (original ? (tuned ? "可交付" : "原稿可交付") : tuned ? "调参版可交付" : "仅储备");
  if (original || tuned)
    rules.push({
      ...projection,
      properties: { ...preview, template: { const: key } },
      ...(original && tuned ? {} : original ? { allOf: [standard] } : { not: standard }),
    });
}
export const draftDelivery = rules.length ? { anyOf: rules } : { not: {} };
