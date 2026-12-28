// 游戏美术图的自由分类：只用于整理、筛选，不参与槽规格与交付。
import { type AttributeDeclaration, z } from "@erp4/sdk";

const CLASSIFICATION_MAX = 80;

export const skinClassificationAttributes: readonly AttributeDeclaration[] = [
  {
    name: "usage",
    title: "分类",
    type: "STRING",
    constraints: { min_length: 1, max_length: CLASSIFICATION_MAX },
    required: false,
    source: "GIVEN",
    key: true,
    description: "自由填写分类，如首页插画、场景装饰、角色；仅用于整理与筛选",
  },
  {
    name: "theme",
    title: "主题",
    type: "STRING",
    constraints: { min_length: 1, max_length: CLASSIFICATION_MAX },
    required: false,
    source: "GIVEN",
    key: true,
    description: "自由填写主题，如果园、太空、海底；仅用于整理与筛选",
  },
];

export const skinClassificationParams = {
  usage: z.string().min(1).max(CLASSIFICATION_MAX).optional().meta({
    title: "分类",
    description: "自由填写，如首页插画、场景装饰、角色；写进件的属性，不参与交付",
  }),
  theme: z.string().min(1).max(CLASSIFICATION_MAX).optional().meta({
    title: "主题",
    description: "自由填写，如果园、太空、海底；写进件的属性，不参与交付",
  }),
};

export function skinClassificationOf(value: {
  readonly usage?: string | undefined;
  readonly theme?: string | undefined;
}) {
  return {
    ...(value.usage === undefined ? {} : { usage: value.usage }),
    ...(value.theme === undefined ? {} : { theme: value.theme }),
  };
}
