import { z } from "@erp4/sdk";
import contract from "./export/contract.json" with { type: "json" };

const frames = {
  width: 1560,
  height: 1880,
  themes: {
    orchard: { name: "橘园站", reference: true },
    bay: { name: "海湾站", reference: true },
    winter: { name: "雪松站", reference: false },
    tea: { name: "月桂茶会", reference: false },
    sakura: { name: "樱灯祭", reference: false },
    circus: { name: "星梦马戏", reference: false },
  },
};
// 制作机与 ERP4 的计划共用登记表，工作台不能指定程序、镜像或主机路径。
export const BakeParams = z.strictObject({
  craft: z.enum(["frame", "fleet", "passengers"]),
  style: z.string().regex(/^[a-z][a-z0-9-]*$/),
});
export const BakeRequest = BakeParams.refine(
  ({ craft, style }) =>
    craft === "frame"
      ? Object.hasOwn(frames.themes, style)
      : contract.selections.some((s) => s.position === craft + "." + style),
  { message: "制作类型与款式不匹配", path: ["style"] },
);
export function bakePlan(input: z.input<typeof BakeRequest>) {
  const { craft, style } = BakeRequest.parse(input);
  const position = `${craft}.${style}`;
  const selection = contract.selections.find((s) => s.position === position);
  if (craft === "frame") {
    if (!Object.hasOwn(frames.themes, style)) throw Error("Unknown frame");
    const theme = frames.themes[style as keyof typeof frames.themes];
    return {
      craft,
      style,
      name: theme.name,
      position: selection?.position ?? null,
      reference: theme.reference,
      outputs: [
        {
          role: "border",
          target: "art.border",
          width: frames.width,
          height: frames.height,
          frames: 1,
          layers: [] as string[],
        },
      ],
    };
  }
  if (!selection) throw Error("Unknown skin");
  const outputs = Object.entries(selection.outputs).map(([role, key]) => {
    const slot = contract.slots.find((s) => s.name === key);
    if (!slot?.spec.frame_width || !slot.spec.frame_height || !slot.spec.frames)
      throw Error("Missing atlas specification");
    const layers = slot.spec.layers ?? [];
    return {
      role,
      target: slot.target ?? slot.name,
      width: slot.spec.frame_width * slot.spec.frames,
      height: slot.spec.frame_height * Math.max(1, layers.length),
      frames: slot.spec.frames,
      layers,
    };
  });
  return { craft, style, name: position, position, reference: false, outputs };
}
