// 本机制作页只注册导航数据。目录由工作台构建产生，链接仅指向该目录内的静态页面。
import { z } from "zod";

const segment = z.string().regex(/^[a-z0-9][a-z0-9_-]*$/);
const declaration = z
  .object({
    title: z.string().trim().min(1),
    description: z.string().trim().min(1),
    pages: z.array(z.object({ id: segment, title: z.string().trim().min(1) })).min(1),
  })
  .refine(({ pages }) => new Set(pages.map((p) => p.id)).size === pages.length, "工作台子页面 ID 重复");

export function readStudios(files: Record<string, unknown>) {
  return Object.entries(files).map(([file, data]) => {
    const [, gameId, id] = z
      .tuple([z.literal("studios"), segment, segment, z.literal("studio.json")])
      .parse(file.split("/").slice(-4));
    const studio = declaration.parse(data);
    return { ...studio, gameId, id, base: `/studios/${gameId}/${id}/` };
  });
}

const studios = import.meta.env.DEV
  ? readStudios(import.meta.glob("../../studios/*/*/studio.json", { eager: true, import: "default" }))
  : [];
export const studiosFor = (gameId: string) => studios.filter((studio) => studio.gameId === gameId);
