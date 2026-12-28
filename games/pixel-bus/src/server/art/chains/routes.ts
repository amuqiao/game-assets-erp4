// 分类只用于检索、出处说明和对照。执行和入参仍由各自的 Job 声明负责。编号沿用历史登记，停用的编号不复用。
import type { ART_CRAFT_SIZES } from "../../../shared/artwork/sizes.ts";

const families = { A: "外部成品", D: "程序绘制", E: "取景加工" } as const;
type Reference = { name: string; url: string; use: string };
const shapes: Reference = {
  name: "MDN Drawing shapes",
  url: "https://developer.mozilla.org/en-US/docs/Web/API/Canvas_API/Tutorial/Drawing_shapes",
  use: "原理对照。使用自有网格绘图函数，不运行 Canvas。",
};
const png: Reference = {
  name: "W3C PNG",
  url: "https://www.w3.org/TR/png-3/",
  use: "格式规范。项目 SDK 读写 PNG，游戏色板另行校验。",
};
const index: Record<keyof typeof ART_CRAFT_SIZES, { code: `${keyof typeof families}${number}`; refs: Reference[] }> = {
  art_process: { code: "E1", refs: [png] },
  art_import: { code: "A7", refs: [png] },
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
