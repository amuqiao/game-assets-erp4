// 本机制作页只注册导航数据。清单 `studios/index.json` 由 `pnpm studios:build` 按游戏声明生成（ADR-0027 §2），这里不扫描目录；
// 链接仅指向该清单登记的目录内的静态页面。
import { z } from "zod";

const segment = z.string().regex(/^[a-z0-9][a-z0-9_-]*$/);
const studio = z
  .object({
    id: segment,
    title: z.string().trim().min(1),
    description: z.string().trim().min(1),
    pages: z
      .array(z.object({ group: z.string().trim().min(1).optional(), id: segment, title: z.string().trim().min(1) }))
      .min(1),
  })
  .refine(({ pages }) => new Set(pages.map((p) => p.id)).size === pages.length, "工作台子页面 ID 重复");
const manifest = z.record(
  segment,
  z.array(studio).refine((list) => new Set(list.map((s) => s.id)).size === list.length, "工作台 ID 重复"),
);

export function readStudios(data: unknown) {
  return Object.entries(manifest.parse(data)).flatMap(([gameId, list]) =>
    list.map((item) => ({ ...item, gameId, base: `/studios/${gameId}/${item.id}/` })),
  );
}

// 清单只有这一个文件；尚未构建时没有这个文件，列表为空。
const files = import.meta.env.DEV
  ? import.meta.glob("../../studios/index.json", { eager: true, import: "default" })
  : {};
const studios = Object.values(files).flatMap(readStudios);
export const studiosFor = (gameId: string) => studios.filter((item) => item.gameId === gameId);
