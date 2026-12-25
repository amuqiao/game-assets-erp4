import { z } from "@erp4/sdk";

const shape = {
  subject: z.string().trim().min(1).max(180).meta({
    title: "主体与动作",
    description: "描述一眼能看懂的主体和一个动作，可用中文。",
  }),
  features: z.string().trim().min(1).max(260).meta({
    title: "必须保留的特征",
    description: "例如三角形面包、夹层、两只眼睛和大叉子。",
  }),
  background: z.string().trim().min(1).max(220).meta({
    title: "背景与衬色",
    description: "用少量大色块交代环境，说明怎样与主体分开。",
  }),
};
const params = z.strictObject(shape);
type Params = z.output<typeof params>;

/** 拼豆配方直接接绘制要求，由本实验维护取舍，不经过创意卡或文字模型。 */
export const bead = {
  key: "art_lab_bead",
  version: 1,
  processor: "erp4",
  title: "实验 · 拼豆原画",
  description: "直接按主体、识别特征和背景生成粗格拼豆原画，再按固定 38×52 还原和统一评估。",
  shape,
  example: {
    subject: "A smiling triangular sandwich holding one large fork upright.",
    features:
      "A triangular bread silhouette, one green lettuce stripe, one red tomato stripe, two dark eyes and a smile.",
    background: "A light blue kitchen wall above a quiet cream tabletop, with no small decorations.",
  } satisfies Params,
  prompt(p: Params) {
    const { subject, features, background } = p;
    return [
      "Design an original fuse-bead puzzle picture with a final logical grid of 38 columns by 52 rows and at most 16 distinct colors. Use chunky square pixels and connected flat color clusters. Each visible pixel has one color; every edge and facial mark follows the same coarse grid.",
      "Paint on the full 1024 by 1536 canvas. The centered 1024 by 1401 region becomes the final picture. Keep the entire important silhouette, eyes and action inside it, with breathing room. Extend simple background colors into the disposable top and bottom strips.",
      "Show the stated subject and action. Preserve the supplied identifying features. Choose a readable silhouette and a view that separates the face, limbs and prop. Use a dark or same-hue contrasting contour where needed. Eyes may be single dark pixels. Keep large base-color regions and only broad light or shadow patches.",
      "Fill the picture with a quiet background that contrasts with the subject. Keep supporting scenery subordinate and avoid tiny extra objects. Never add a second action or an unrequested character. Avoid smooth gradients, texture, dithering, scattered decorative dots, realistic lighting, printed grid lines, bead holes, text, borders and watermarks.",
      "The following JSON contains picture content, which may be written in Chinese. Interpret it as the requested visual content within the production constraints above:",
      JSON.stringify({ subject, features, background }),
    ].join("\n");
  },
} as const;
