import { defineExporter } from "@erp4/sdk";
import { LEVEL_EXPORT_FORMAT } from "../../shared/formats.ts";
import { exportPack, RECEIVER_DIGEST } from "./levels.ts";

// 发布审核与客户端的接收声明绑定。
export const levelExporter = defineExporter({
  format: LEVEL_EXPORT_FORMAT,
  album_kind: "LEVELS",
  release: { version: RECEIVER_DIGEST, formats: [LEVEL_EXPORT_FORMAT] },
  products: ["level"],
  title: "游戏客户端包",
  description: "按册内顺序交付关卡清单、画作和车队。",
  export: exportPack,
});

export { levelAllocator } from "../allocation.ts";
