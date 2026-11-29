// 游戏的配置问题（Y2，ADR-0040 §2.10）：读时由登记的配置检查器算出，按 `code` 排序；游戏级问题只有这一个出口。
// 一次取全（一页 200 条），按对象种类在本地筛：首页计数，游戏接入与系统状态列出，产品抽屉挑出自己阶梯的那条。
import type { components } from "@erp4/api-types";
import { useQuery } from "@tanstack/react-query";
import { api, unwrap } from "../client.ts";

export type ConfigIssue = components["schemas"]["ConfigIssue"];

const WHOLE = { page: 1, page_size: 200 } as const;

/** Y2：本游戏的全部配置问题。 */
export const useConfigIssues = (gameId: string) =>
  useQuery({
    queryKey: [gameId, "config-issues", WHOLE],
    queryFn: async () =>
      unwrap(
        await api.GET("/api/games/{game_id}/config-issues", { params: { path: { game_id: gameId }, query: WHOLE } }),
      ),
  });
