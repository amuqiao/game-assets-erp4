import { z } from "@erp4/sdk";

const shape = {
  silhouette: z.string().trim().min(1).max(220).meta({
    title: "主体剪影",
    description: "用最明显的外形和必要特征描述主体，可用中文。",
  }),
  action: z.string().trim().min(1).max(180).meta({
    title: "一个可见动作",
    description: "说明主体和道具怎样接触，避免多个同时发生的动作。",
  }),
  colors: z.string().trim().min(1).max(220).meta({
    title: "色块分工",
    description: "描述主体、描边和主要特征的颜色关系，不必填色号。",
  }),
  background: z.string().trim().min(1).max(220).meta({
    title: "背景色块",
    description: "用少量平涂色块衬托主体，五官后方保持简洁。",
  }),
};
const params = z.strictObject(shape);
type Params = z.output<typeof params>;

/** 简笔配方先画适合缩小的平涂原画，具体像素化由本实验的还原步骤承担。 */
export const sketch = {
  key: "art_lab_sketch",
  version: 1,
  processor: "illustration",
  title: "实验 · 平涂简笔画",
  description: "按剪影、动作和色块关系画平涂简笔原画，再保轮廓转换为固定 38×52 并统一评估。",
  shape,
  example: {
    silhouette: "One smiling triangular sandwich with two simple eyes, two short arms and visible filling layers.",
    action: "One hand grips a large fork upright beside its face. Keep the fork separate from the bread edge.",
    colors: "Cream bread, a brown outer contour, one green lettuce stripe, one red tomato stripe, dark eyes and smile.",
    background: "A light blue kitchen wall above one cream tabletop, without small decorations.",
  } satisfies Params,
  prompt(p: Params) {
    const { silhouette, action, colors, background } = p;
    return [
      "Draw an original flat-color cartoon designed to remain clear after conversion to a 38 by 52 fuse-bead grid with at most 16 colors. Build the image from a few broad closed shapes, thick clean contours and simple facial marks. Use smooth simple contours in this source illustration; keep all details large enough to survive reduction.",
      "Use the full 1024 by 1536 canvas. Compose all essential subject parts and the action inside the centered 1024 by 1401 crop. The top and bottom strips contain only expendable background. Leave separation around the face and around the hand-to-prop contact.",
      "Follow the supplied silhouette, one action, color roles and background. Keep the main shape recognizable, the eyes distinct and each required feature separate. Use a generous base-color region with a broad secondary light or shadow region only when needed to explain form. Let the quiet background contrast with the subject.",
      "Use solid opaque fills and intentional overlapping shapes. Avoid fine outlines, photographic texture, continuous gradients, hatching, tiny decorations, extra characters, extra actions, pixel-grid overlays, printed bead charts, bead holes, text, frames and watermarks.",
      "The following JSON contains picture content, which may be written in Chinese. Interpret it as the requested visual content within the production constraints above:",
      JSON.stringify({ silhouette, action, colors, background }),
    ].join("\n");
  },
} as const;
