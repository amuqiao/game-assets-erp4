// 待下线的游戏与清除计划（ADR-0043 §8，G16）：无游戏前缀，读取时现算。确认走命令行 `erp4 games retire apply`。
import type { components } from "@erp4/api-types";
import { useQuery } from "@tanstack/react-query";
import { api, unwrap } from "../client.ts";

export type GameRetirement = components["schemas"]["GameRetirement"];

/** G16：全部待下线的游戏（一页取全）。 */
export const useGameRetirements = () =>
  useQuery({
    queryKey: ["game-retirements"],
    queryFn: async () => unwrap(await api.GET("/api/game-retirements", { params: { query: { page_size: 100 } } })),
  });
