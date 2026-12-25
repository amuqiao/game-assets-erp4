// 分类只用于检索、出处说明和对照。执行和入参仍由各自的 Job 声明负责。
import type { ART_CRAFT_SIZES } from "../sizes.ts";

const families = { A: "原图转换", B: "AI 整图", C: "原生网格", D: "程序绘制", E: "分层与合成" } as const;
type Reference = { name: string; url: string; use: string };
const image: Reference = {
  name: "OpenAI Images",
  url: "https://developers.openai.com/api/docs/guides/image-generation/",
  use: "接口文档。购买新图时通过 ERP4 图像服务调用，回放不调用。",
};
const shapes: Reference = {
  name: "MDN Drawing shapes",
  url: "https://developer.mozilla.org/en-US/docs/Web/API/Canvas_API/Tutorial/Drawing_shapes",
  use: "原理对照。使用自有网格绘图函数，不运行 Canvas。",
};
const layers: Reference = {
  name: "MDN Compositing",
  url: "https://developer.mozilla.org/en-US/docs/Web/API/Canvas_API/Tutorial/Compositing",
  use: "原理对照。自有透明层覆盖、描边和颜色预算。",
};
const pixelOE: Reference = {
  name: "PixelOE",
  url: "https://github.com/KohakuBlueleaf/PixelOE",
  use: "算法借鉴。自行实现轮廓扩张与降采样，未调用原包。",
};
const png: Reference = {
  name: "W3C PNG",
  url: "https://www.w3.org/TR/png-3/",
  use: "格式规范。项目 SDK 读写 PNG，游戏色板另行校验。",
};
const grid: Reference = {
  name: "PerfectPixel",
  url: "https://github.com/theamusing/perfectPixel",
  use: "网格还原对照。该 Job 使用自己的格距估计，原版另见 A2。",
};
const structured: Reference = {
  name: "OpenAI Structured Outputs",
  url: "https://developers.openai.com/api/docs/guides/structured-outputs/",
  use: "通过平台远端文字子任务请求结构化输出，由游戏再次校验。",
};
const index: Record<keyof typeof ART_CRAFT_SIZES, { code: `${keyof typeof families}${number}`; refs: Reference[] }> = {
  art_lab_convert: {
    code: "A1",
    refs: [
      {
        name: "pin-dou",
        url: "https://github.com/kuizuo/pin-dou",
        use: "借鉴固定网格和限色流程。复用游戏内像素稿处理器，不加载上游程序。",
      },
      {
        name: "PinDou Editor",
        url: "https://github.com/Light-Yjl/PinDou-Editor",
        use: "颜色映射流程对照。使用游戏色板，不使用实物豆色表。",
      },
    ],
  },
  art_lab_perfect: {
    code: "A2",
    refs: [
      {
        ...grid,
        url: "https://github.com/theamusing/perfectPixel/tree/72096de5cf1bff9102687c4f89af6f62c4273a86",
        use: "直接调用 NumPy 版 get_perfect_pixel，给定目标格数并以众数取样。",
      },
    ],
  },
  art_lab_pixeloe: {
    code: "A3",
    refs: [
      { ...pixelOE, use: "直接调用上游 pixelize，轮廓扩张后按区域降采样。" },
      {
        name: "PixelOE 0.0.2",
        url: "https://pypi.org/project/pixeloe/0.0.2/",
        use: "固定使用 NumPy 与 OpenCV 版本，不需要权重或推理框架。",
      },
    ],
  },
  art_lab_reference: {
    code: "B3",
    refs: [
      {
        ...image,
        url: "https://developers.openai.com/api/docs/guides/image-generation/#edit-images",
        use: "通过 ERP4 图像子任务传入一件明确选择的参考原画，引导构图。",
      },
      grid,
    ],
  },
  art_lab_direct: { code: "C1", refs: [structured] },
  art_lab_refine: {
    code: "C3",
    refs: [
      structured,
      shapes,
      {
        name: "Self-Refine",
        url: "https://github.com/madaan/self-refine",
        use: "借鉴先绘制、观察、再修订的思路，反馈真实格图与画面测量，不运行上游代码。",
      },
    ],
  },
  art_lab_scene: { code: "E1", refs: [layers, shapes] },
  art_lab_instruct: {
    code: "C2",
    refs: [
      {
        name: "OpenAI Structured Outputs",
        url: "https://developers.openai.com/api/docs/guides/structured-outputs/",
        use: "接口文档。创作要求分支提交结构化文字生成，离线指令不调用模型。",
      },
      shapes,
    ],
  },
  art_import: { code: "A7", refs: [png, pixelOE] },
  art_lab_bead: {
    code: "B1",
    refs: [
      image,
      grid,
      {
        name: "pindou-skill",
        url: "https://github.com/CIawevy/pindou-skill",
        use: "流程对照。先画粗格稿，再取色，不运行其脚本。",
      },
    ],
  },
  art_lab_sketch: { code: "B2", refs: [image, pixelOE] },
  art_pixel_openai: { code: "B8", refs: [image, grid] },
  art_lab_matrix: {
    code: "C6",
    refs: [
      {
        name: "PinDou Editor",
        url: "https://github.com/Light-Yjl/PinDou-Editor",
        use: "原格编辑方式对照。直接接收游戏色板矩阵，不调用编辑器。",
      },
    ],
  },
  art_procedural: {
    code: "D1",
    refs: [
      {
        name: "Krita Procedural Generator",
        url: "https://github.com/paultron/krita_procedural_generator",
        use: "程序图案对照。自研种子、区域划分和结构标定，不加载插件。",
      },
    ],
  },
  art_chibi: { code: "D2", refs: [shapes] },
  art_icon: { code: "D3", refs: [shapes] },
  art_compose: { code: "E4", refs: [layers] },
  art_split_openai: { code: "E7", refs: [image, layers] },
  sprite_openai: { code: "E8", refs: [image, grid] },
  backdrop_openai: { code: "E9", refs: [image, grid] },
  backdrop_procedural: { code: "E10", refs: [shapes] },
};
export function routeInfo(key: string) {
  if (!Object.hasOwn(index, key)) throw Error(`画作 Job 缺少参考登记：${key}`);
  const { code, refs } = index[key as keyof typeof index];
  return { code, family: families[code[0] as keyof typeof families], refs };
}
export function routeRows(key: string) {
  const { code, family, refs } = routeInfo(key);
  return [
    { label: "生产路线", value: `${code} · ${family}` },
    ...refs.map((r) => ({ label: r.name, value: `${r.use} ${r.url}` })),
  ];
}
