// B2-0019。只交付已发布的游戏配置，禁止把其他册的投影视为正式配置。
import { createHash } from "node:crypto";
import { defineExporter, type ExportOutput, type ExportSnapshot, slotManifestDigest } from "@erp4/sdk";
import { defaultMotion, type MotionConfig, MotionConfigError, readMotion } from "../../shared/motion/config.ts";
import { MOTION_SLOT_SPEC } from "./product.ts";

const format = "bead-bus2.motion";
const use = defaultMotion.use;
export function manifestForMotion({ template, version, source_sha256 }: MotionConfig) {
  return {
    format: "erp4.slot-manifest/1",
    game_id: "bead-bus2",
    pack: "home.motion",
    slots: [{ name: use, product_id: "procedural_motion", spec: { use, template, version, source_sha256 } }],
  } as const;
}
export const departureManifest = manifestForMotion(defaultMotion);
function reject(message: string): ExportOutput {
  return { problems: [{ code: "MOTION_DELIVERY_INVALID", message }] };
}
export function exportMotion({ album, slots }: ExportSnapshot): ExportOutput {
  const binding = album.manifest;
  if (
    album.format !== format ||
    album.exporter !== format ||
    album.game_id !== departureManifest.game_id ||
    !binding ||
    binding.game_id !== album.game_id ||
    binding.pack !== departureManifest.pack
  )
    return reject("请从绑定当前 home.motion 清单的正式配置册导出，不能投影其他册");
  const [slot] = slots;
  if (
    slots.length !== 1 ||
    !slot ||
    slot.name !== use ||
    slot.target !== use ||
    slot.state !== "ACTIVE" ||
    slot.part !== null ||
    slot.variant !== 1 ||
    slot.cells.length !== 1
  )
    return reject("加载过场需要唯一的有效单格 departure 槽");
  const spec = MOTION_SLOT_SPEC.schema.safeParse(slot.spec);
  const item = slot.cells[0]?.item;
  if (!spec.success || !item || item.product !== "procedural_motion" || item.media_type !== "application/json")
    return reject("请核对过场槽规格和程序动效原件");
  try {
    const config = readMotion(item.content);
    if (binding.digest !== slotManifestDigest(manifestForMotion(config))) return reject("清单与所选动效不匹配");
    for (const [k, v] of Object.entries(spec.data as Record<string, unknown>)) {
      if (config[k as keyof typeof config] !== v) return reject("模板与过场槽不匹配");
    }
  } catch (e) {
    if (e instanceof MotionConfigError) return reject("动效原件无效，请核对模板、摘要和参数");
    throw e;
  }
  if (createHash("sha256").update(item.content).digest("hex") !== item.sha256) return reject("动效原件摘要不符");
  // 保留原件的空白与键顺序，消费端可以按字节核验原件。
  const data = {
    format: "bead-bus2.motion-pack@1",
    game_id: album.game_id,
    pack: binding.pack,
    manifest_sha256: binding.digest,
    album_id: album.id,
    revision: album.revision,
    published_at: album.published_at,
    slot: slot.name,
    item_id: item.item_id,
    original_sha256: item.sha256,
    original: new TextDecoder("utf-8", { fatal: true }).decode(item.content),
  };
  return {
    files: [
      {
        name: "departure.json",
        media_type: "application/json",
        bytes: new TextEncoder().encode(`${JSON.stringify(data, null, 2)}\n`),
      },
    ],
  };
}

export const motionExporter = defineExporter({
  format,
  title: "加载过场配置",
  description: "从 home.motion 册交付 departure 槽的模板身份、参数与来源，仅适用于内置了对应模板的游戏。",
  needs_source_bytes: false,
  export: exportMotion,
});
