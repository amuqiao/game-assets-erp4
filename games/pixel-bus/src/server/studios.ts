// 本机工作台声明（ADR-0027 §2「本机工作台与种子」）：构建脚本 `studios/<id>/build.mjs` 与 `check.mjs` 也读这份，
// 页面清单只写一处。工作台只在开发机构建，不进发布包。
import type { StudioDeclaration } from "@erp4/sdk";

export const STUDIOS = [
  {
    id: "bead",
    title: "拼豆工作台",
    description: "打开外部 PNG、母版 ZIP 或素材库已有画作。按关卡画幅取景，预览并生成独立的待审核件。",
    pages: [{ id: "index", title: "取景生产" }],
  },
  {
    id: "passengers",
    title: "乘客工作台",
    description: "检查乘客模型、九帧动作、关卡密排与商店图。试制参数只影响本机预览。",
    pages: [
      { id: "model", group: "制作", title: "造型" },
      { id: "motion", group: "制作", title: "动作" },
      { id: "camera", group: "制作", title: "取景" },
      { id: "material", group: "制作", title: "材质" },
      { id: "level", group: "验收", title: "关卡" },
      { id: "delivery", group: "验收", title: "验收" },
      { id: "compare", group: "对比", title: "比例" },
      { id: "bodies", group: "对比", title: "造型对照" },
    ],
  },
] as const satisfies readonly StudioDeclaration[];
