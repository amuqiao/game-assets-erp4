// 已审查的独立模板。更新画法必须另发版本，保留此条与原文件。
export const catV1Sha256 = "4401cac7e4abbce494ff95361b73c2ff72a0b686570af7ec4b9a1e18d5c53db1";

// 每个键仅注册已经审查的精确版本。原件只能选键，不接受文件名和外部脚本。
export const motionTemplates = {
  cat_pixel: { title: "小猫扑像素", file: "cat-v1.ts", sha: catV1Sha256 },
  line_bus: {
    title: "白线小巴",
    file: "bus-v1.ts",
    sha: "31246f639c54cd69d991cbd8be7c62b08a74954655577e968c75778b851bb6ed",
  },
  puppy_bus: {
    title: "小狗追小巴",
    file: "puppy-v1.ts",
    sha: "c01eb9f21e8a6d037d05017828efab2e8fe065283c83235b57ad4562b525fc43",
  },
  heart_bus: {
    title: "像素心小巴",
    file: "heart-v1.ts",
    sha: "a9a4ec3544617562601a243d0b631f01a2476499b5b0df1f6c54a79aa0448c56",
  },
} as const;

export type MotionTemplate = keyof typeof motionTemplates;

export function isMotionTemplate(value: unknown): value is MotionTemplate {
  return typeof value === "string" && Object.hasOwn(motionTemplates, value);
}

// 按固定顺序核验原画、共享时钟和调参画笔。
export const tunedHashes: Readonly<Record<MotionTemplate, string>> = {
  cat_pixel: "82a44afb9e24778d7a13a470efd3103653e44c3ff70d3a2f633c2cc9d869525a",
  line_bus: "ecee09fede70fa56d9adcfa787b4c15c19e3f8a82b7eca87fb1ed699be653465",
  puppy_bus: "9e9d60c88317423f1984e630f2eb44d24645aa1f2b04b1b6983f54acd866449d",
  heart_bus: "95b8a4196952531bd9a7ff47b51d89f8a8cd8fd75440133a1df38d069e175e3f",
};
