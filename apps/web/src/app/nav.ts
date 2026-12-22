// The navigation (ADR-0036 §1), cut to the pages that exist: 首页 first, then groups whose pages appear with their page,
// never shown disabled. The order of groups and of pages inside a group follows ADR-0036 §1.
import { AppstoreOutlined, BookOutlined, ExperimentOutlined, HomeOutlined, SettingOutlined } from "@ant-design/icons";
import type { ComponentType } from "react";

export interface NavPage {
  readonly to:
    | "/games/$gameId"
    | "/games/$gameId/production/new"
    | "/games/$gameId/jobs"
    | "/games/$gameId/studios"
    | "/games/$gameId/items"
    | "/games/$gameId/albums"
    | "/games/$gameId/products"
    | "/games/$gameId/operators"
    | "/games/$gameId/integration"
    | "/games/$gameId/play-shares"
    | "/games/$gameId/system-status"
    | "/games/$gameId/schedules"
    | "/games/$gameId/trash"
    | "/games/$gameId/audit-records";
  readonly title: string;
}

export interface NavGroup {
  readonly title: string;
  readonly icon: ComponentType;
  readonly pages: readonly NavPage[];
}

/** 首页: the first entry, on its own (ADR-0036 §1). */
export const NAV_HOME: NavPage & { readonly icon: ComponentType } = {
  to: "/games/$gameId",
  title: "首页",
  icon: HomeOutlined,
};

export const NAV_GROUPS: readonly NavGroup[] = [
  {
    title: "生产",
    icon: ExperimentOutlined,
    pages: [
      { to: "/games/$gameId/production/new", title: "新建生产" },
      { to: "/games/$gameId/studios", title: "游戏工作台" },
      { to: "/games/$gameId/jobs", title: "生产记录" },
      { to: "/games/$gameId/schedules", title: "定时生产" },
    ],
  },
  { title: "素材", icon: AppstoreOutlined, pages: [{ to: "/games/$gameId/items", title: "素材库" }] },
  { title: "编排", icon: BookOutlined, pages: [{ to: "/games/$gameId/albums", title: "册" }] },
  {
    title: "设置",
    icon: SettingOutlined,
    pages: [
      { to: "/games/$gameId/products", title: "产品与档位" },
      { to: "/games/$gameId/operators", title: "算子" },
      { to: "/games/$gameId/integration", title: "游戏接入" },
      { to: "/games/$gameId/play-shares", title: "试玩分享" },
      { to: "/games/$gameId/trash", title: "回收站" },
      { to: "/games/$gameId/audit-records", title: "操作记录" },
      { to: "/games/$gameId/system-status", title: "系统状态" },
    ],
  },
];

/** Where a game opens. */
export const GAME_START: NavPage["to"] = NAV_HOME.to;

/** The page a route belongs to: itself, or the list page above a detail page (`/items/$itemId` → 素材库). */
export function navPageOf(fullPath: string): NavPage | undefined {
  // The home page is the game route's index: its full path ends in a slash.
  if (fullPath === `${NAV_HOME.to}/`) return NAV_HOME;
  return NAV_GROUPS.flatMap((group) => group.pages).find(
    (page) => fullPath === page.to || fullPath.startsWith(`${page.to}/`),
  );
}
