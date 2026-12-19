// 首页图是游戏美术图的一种创作入口，复用同一次生产与交付，不新增产品或平台工具。
import { choice, itemRef, z } from "@erp4/sdk";
import { SKIN_SPECIFIED, specifiedParams, specifiedProblems } from "../style/specified.ts";
import { SLOT_NAME } from "./content.ts";

const creativeText = (title: string, description: string, examples: string[]) =>
  z.string().trim().min(1).max(400).optional().meta({ title, description, examples });

export const HomeImageGenerateParams = z
  .strictObject({
    theme: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .meta({
        title: "主题",
        description: "只填主题即可生成完整首页。地点、季节和节日可以自由组合。",
        examples: ["晴日公路", "海岛午后", "深海奇遇", "秋日银杏"],
      }),
    artwork: creativeText(
      "画作内容",
      "只描述画窗里的像素画，建议写一个主角和一个动作。可与旅行主题不同，留空由模型创作。",
      ["小奶牛举着向日葵迎风走", "戴潜水镜的海獭抱着珍珠仰泳", "小章鱼用两条触手比心", "松鼠把银杏叶当作降落伞"],
    ),
    direction: creativeText("补充创意", "可指定画窗载体、车辆、旅伴或氛围。留空时由模型按主题构思，沿用首页构图。", [
      "暖黄站牌，薄荷蓝小巴，柯基探头迎风",
      "冲浪板形候车牌，珊瑚红小巴，海鸥站在车顶",
      "黄铜圆舷窗，金黄色潜艇巴士，小海豹趴在车窗边",
      "原木画牌，孔雀绿小巴，橘猫伸爪接落叶",
    ]),
    quality: choice({ low: "低（最便宜）", medium: "中", high: "高" }).default("medium").meta({ title: "生图质量" }),
    style: itemRef("style")
      .optional()
      .meta({ title: "画风", description: "可选画风，参考图与提示词沿用游戏美术图生产" }),
    target_slot: z.string().regex(SLOT_NAME).default("home.illustration").meta({ title: "目标槽" }),
    ...specifiedParams(SKIN_SPECIFIED, "指定参考：仅启发构图、画风与氛围，不复制旧主体"),
  })
  .superRefine((params, issue) => {
    for (const { path, message } of specifiedProblems(params, SKIN_SPECIFIED))
      issue.addIssue({ code: "custom", path: [path], message });
  });

export const homeReferencePrompt = (count: number) =>
  `前${count}张为指定参考，仅启发构图、画风与氛围。后续参考只用于画风。不复制旧主体，以本次主题重新创作。`;

/** 模板维护游戏识别与手机构图，具体载体、车辆和环境依自由主题创作。 */
export function homeImagePrompt(params: z.output<typeof HomeImageGenerateParams>): string {
  return [
    "创作一张 Pixel Bus 旅行游戏首页插画。",
    `主题：${params.theme}`,
    params.style === undefined
      ? "默认采用动画电影质感的2.5D微缩插画，哑光材质、柔和圆角、清晰轮廓、暖色高光与接触阴影。"
      : "整体色彩、材质与光影采用指定画风，保持清晰轮廓和空间层次。",
    "用简洁大色面概括环境，远景留白透气，减少纹理与细碎装饰。画作与小巴是一眼能看到的两大主体。只有窗内的画用像素风，用大颗粒的方形彩色色块拼成清晰的粗方格，缩小时仍能读懂。",
    "依主题自由创作当地环境、画作载体与小巴交通工具。画窗是场景中真实物件的一部分，与交通工具自然融合，形状与材质符合当地环境。",
    params.artwork === undefined
      ? "依主题自由创作像素画内容，选一个正在做有趣动作的小动物或拟人小物，轮廓鲜明。"
      : `窗口内像素画独立内容：\n${params.artwork}\n它是图画内容，不是要写出的文字，不用它替换外部旅行主题。`,
    "一辆车头朝左、适合当地通行的小巴。立体彩色方块乘客与一只可爱旅伴共同旅行，用一个小动作表现轻松互动。",
    "默认构图将画窗放在中上部，画芯宽约占画面一半。小巴在中下部，车身可以遮住画框下沿，保留画中主角，形成前后层次。",
    "1024×1536竖屏，不透明满幅背景。画芯和完整车身轮廓，包括车头和车尾，都收在中间约三分之二宽内，左右留可裁切的环境空间。",
    ...(params.direction === undefined
      ? []
      : [
          `补充创意：\n${params.direction}`,
          "场景、载体、车辆、旅伴和构图与默认建议冲突时，以补充创意为准。保留两大主体、指定的画中内容和左右裁切留白。",
        ]),
    "每名立体方块乘客的头只有一张脸，一对眼睛和一张嘴集中在同一个正面。侧面、背面和顶面不画五官，可保留帽子和发饰。乘客可自然转头，即使从斜侧看，也不在相邻面重复、镜像或跨棱再画脸。如有参考图，参考图中同头多脸必须纠正。",
    "禁止文字、字母、数字、图标、按钮、UI、品牌标志、写实和杂乱堆砌。",
  ].join("\n");
}
