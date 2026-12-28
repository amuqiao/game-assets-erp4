import { defineAssetContract, z } from "@erp4/sdk";
import type { PackProblem } from "@erp4/sdk/asset-pack";
import { formalContentProblems } from "../content-usage.ts";
import { ModelImage } from "../skin/slot-spec.ts";
import { TitleParams } from "../title-job.ts";
import { modelOutput } from "./asset-delivery.ts";
import definition from "./contract.json" with { type: "json" };

const side = z.int().positive();
const titleDetails = z
  .strictObject({
    text: TitleParams.shape.text,
    style: TitleParams.shape.style.unwrap(),
    font: z.string().regex(/^[a-f0-9]{64}$/),
    size: z.tuple([side, side]),
    bounds: z.tuple([side, side, side, side]),
  })
  .refine(({ size: [w, h], bounds: [l, t, r, b] }) => l < r && r < w && t < b && b < h);

// 接收端固定的画框开口与伸缩区，制作模板的几何变化必须同时通过合同回归。
const frameDetails = z
  .strictObject({
    theme: z.string().regex(/^[a-z][a-z0-9-]*$/),
    name: z.string().trim().min(1),
    pattern: z.enum(["paw", "tail"]),
    skylineEnd: side,
    geometry: z.strictObject({
      width: z.literal(390),
      height: z.literal(470),
      density: z.literal(4),
      crown: z.literal(80),
      skyStart: z.literal(36),
      opening: z.literal(61),
      clear: z.literal(70),
      side: z.literal(25),
      railInk: z.literal(94),
      footStart: z.literal(420),
      turn: z.literal(452),
      capDepth: z.literal(12),
    }),
  })
  .refine(({ geometry, skylineEnd }) => skylineEnd > geometry.skyStart && skylineEnd <= geometry.width / 2);

// 游戏只检查自己的组合语义，槽位覆盖和文件校验由平台承担。
export const deliveryContract = defineAssetContract(definition, (cells) => {
  const problems: PackProblem[] = [];
  const registered = new Set(definition.slots.map((s) => s.name));
  for (const { slot, item, slot_index, cell_id } of cells) {
    const fail = (reason: string) =>
      problems.push({ slot_index, cell_id, code: "ASSET_ROLE_INVALID", message: `「${slot.name}」${reason}` });
    for (const message of formalContentProblems(item.attributes)) fail(message);
    if (!registered.has(slot.name)) {
      if (item.bake_output && item.bake_output.sha256 !== item.sha256) fail("储备图与烘焙凭据的摘要不符");
      continue;
    }
    if (slot.name === "home.title" || slot.name.startsWith("frame.")) {
      const result = ModelImage.safeParse(modelOutput(item));
      const role = slot.name === "home.title" ? "home.title" : "art.border";
      if (
        !result.success ||
        result.data.item !== item.item_id ||
        result.data.sha256 !== item.sha256 ||
        result.data.slot !== role
      )
        fail("模型凭据与选件不符");
      else if (role === "home.title") {
        const title = titleDetails.safeParse(result.data.details);
        if (!title.success || title.data.size[0] !== slot.spec?.width || title.data.size[1] !== slot.spec?.height)
          fail("标题造型、画布尺寸或裁切范围不符合交付要求");
      } else if (!frameDetails.safeParse(result.data.details).success) fail("画框主题、开口或伸缩区不符合交付要求");
    } else if (slot.name.endsWith(".drive")) {
      if (item.attributes.target_slot !== slot.target) fail("关卡图用途不符");
    } else if (slot.name.endsWith(".portrait")) {
      const role = String(item.attributes.target_slot);
      if (!role.startsWith(slot.name.split(".")[0] + ".") || !role.endsWith(".portrait")) fail("请放入同类展示图");
    } else if (slot.name !== "departure" && item.attributes.target_slot !== slot.target) fail("用途不符");
  }
  return problems;
});
