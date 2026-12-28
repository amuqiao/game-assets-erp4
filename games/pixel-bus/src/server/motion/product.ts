import { type AttributeValues, defineProduct, defineSlotSpec, z } from "@erp4/sdk";
import { MOTION_MAX_BYTES, MotionConfigError, readMotion } from "../../shared/motion/config.ts";
import { isMotionTemplate, motionTemplates, tunedHashes } from "../../shared/motion/manifest.ts";
import { formalContentConditions, formalContentProblems, stockUsageAttribute } from "../content-usage.ts";

export const MOTION_SLOT_SPEC = defineSlotSpec({
  schema: z
    .strictObject({
      use: z.literal("departure"),
      template: z.enum(Object.keys(motionTemplates)),
      version: z.union([z.literal(1), z.literal(2)]),
      source_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .refine(
      (s) => s.version === 1 || (isMotionTemplate(s.template) && s.source_sha256 === tunedHashes[s.template]),
      "Invalid tuned template digest",
    ),
  conditions: (spec) => [
    ...formalContentConditions,
    { attribute: "use", op: "EQ", value: spec.use },
    { attribute: "template", op: "EQ", value: spec.template },
    { attribute: "version", op: "EQ", value: spec.version },
    { attribute: "source_sha256", op: "EQ", value: spec.source_sha256 },
  ],
});

export function validateMotionContent(bytes: Uint8Array): readonly string[] {
  try {
    readMotion(bytes);
    return [];
  } catch (error) {
    if (error instanceof MotionConfigError) return [`程序动效原件不合格：${error.message}`];
    throw error;
  }
}

export function measureMotionContent(bytes: Uint8Array): AttributeValues {
  const motion = readMotion(bytes);
  return {
    use: motion.use,
    template: motion.template,
    version: motion.version,
    source_sha256: motion.source_sha256,
    ink: motion.params.ink,
  };
}

export const proceduralMotion = defineProduct({
  id: "procedural_motion",
  title: "程序动效",
  description: "选定内置模板的精确版本与参数；画法由源码维护，修改参数另建一件",
  attributes: [
    stockUsageAttribute,
    {
      name: "title",
      title: "名称",
      type: "STRING",
      constraints: { min_length: 1, max_length: 80 },
      required: true,
      source: "GIVEN",
    },
    {
      name: "use",
      title: "使用场景",
      type: "ENUM",
      enum_values: [{ value: "departure", title: "加载过场" }],
      required: true,
      source: "MEASURED",
      key: true,
    },
    {
      name: "template",
      title: "模板",
      type: "ENUM",
      enum_values: Object.entries(motionTemplates).map(([value, { title }]) => ({ value, title })),
      required: true,
      source: "MEASURED",
      key: true,
    },
    {
      name: "version",
      title: "模板版本",
      type: "INTEGER",
      constraints: { min: 1, max: 2 },
      required: true,
      source: "MEASURED",
      key: true,
    },
    {
      name: "source_sha256",
      title: "源码摘要",
      type: "STRING",
      constraints: { min_length: 64, max_length: 64 },
      required: true,
      source: "MEASURED",
    },
    {
      name: "ink",
      title: "线条颜色",
      type: "STRING",
      constraints: { min_length: 7, max_length: 7 },
      required: true,
      source: "MEASURED",
    },
  ],
  title_attribute: "title",
  summary_attributes: ["production_usage", "use", "template", "version", "ink"],
  media: { content: ["application/json"], max_bytes: MOTION_MAX_BYTES },
  sources: [
    {
      role: "derived_from_motion",
      title: "衍生自程序动效",
      product: "procedural_motion",
      required: false,
      production_only: true,
    },
  ],
  importable: true,
  validate_content: validateMotionContent,
  measure_content: measureMotionContent,
  slot_spec: MOTION_SLOT_SPEC,
  delivery: (item) =>
    formalContentProblems(item.attributes).length
      ? { problems: [{ code: "CONTENT_USAGE_NOT_PRODUCTION", message: "只允许交付正式制作的素材" }] }
      : { kind: "json", blocks: {} },
  delivery_check:
    ({ spec }) =>
    (bytes, attributes) => {
      const usage = formalContentProblems(attributes);
      if (usage.length) return usage;
      const problems = validateMotionContent(bytes);
      if (problems.length) return problems;
      const parsed = MOTION_SLOT_SPEC.schema.safeParse(spec);
      if (!parsed.success || !parsed.data || typeof parsed.data !== "object") return ["缺少有效的动效模板规格"];
      const measured = measureMotionContent(bytes);
      return Object.entries(parsed.data).every(([key, value]) => measured[key] === value)
        ? []
        : ["动效内容与槽位要求的模板、版本或源码摘要不符"];
    },
  appearance: { icon: "PICTURE", color: "CYAN" },
});
