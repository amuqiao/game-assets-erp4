// 本机工作台声明（ADR-0027 §2「本机工作台与种子」）：id 格式、工作台 id 与页 id 唯一、有标题与说明、至少一页。

import type { GameDeclaration } from "@erp4/sdk";
import { isNonEmptyText, type Problems } from "./problems.ts";

/** 小写字母、数字、短横线、下划线，首字符为字母或数字（既是目录名也是 URL 段与 `<id>.html`）。 */
export const STUDIO_ID = /^[a-z0-9][a-z0-9_-]*$/;

export function checkStudios(problems: Problems, game: GameDeclaration): void {
  const studios = game.studios ?? [];
  problems.duplicates(`game ${game.id}`, "studio id", studios, (s) => s.id);
  for (const studio of studios) {
    const at = `game ${game.id} studio "${studio.id}"`;
    if (!STUDIO_ID.test(studio.id))
      problems.add(at, "id must be lowercase letters, digits, '-' or '_', starting with a letter or digit");
    if (!isNonEmptyText(studio.title)) problems.add(at, "has no title");
    if (!isNonEmptyText(studio.description)) problems.add(at, "has no description");
    if (studio.pages.length === 0) problems.add(at, "has no pages");
    problems.duplicates(at, "page id", studio.pages, (p) => p.id);
    for (const page of studio.pages) {
      if (!STUDIO_ID.test(page.id))
        problems.add(
          at,
          `page id "${page.id}" must be lowercase letters, digits, '-' or '_', starting with a letter or digit`,
        );
      if (page.group !== undefined && !isNonEmptyText(page.group))
        problems.add(at, `page "${page.id}" has an empty group`);
      if (!isNonEmptyText(page.title)) problems.add(at, `page "${page.id}" has no title`);
    }
  }
}
