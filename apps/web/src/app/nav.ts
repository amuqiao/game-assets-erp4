// The navigation (ADR-0036 §1), cut to the pages that exist: groups and pages appear with their page, never shown
// disabled. The order of groups and of pages inside a group follows ADR-0036 §1.
import { AppstoreOutlined, SettingOutlined } from "@ant-design/icons";
import type { ComponentType } from "react";

export interface NavPage {
  readonly to: "/games/$gameId/items" | "/games/$gameId/integration" | "/games/$gameId/system-status";
  readonly title: string;
}

export interface NavGroup {
  readonly title: string;
  readonly icon: ComponentType;
  readonly pages: readonly NavPage[];
}

export const NAV_GROUPS: readonly NavGroup[] = [
  { title: "素材", icon: AppstoreOutlined, pages: [{ to: "/games/$gameId/items", title: "素材库" }] },
  {
    title: "设置",
    icon: SettingOutlined,
    pages: [
      { to: "/games/$gameId/integration", title: "游戏接入" },
      { to: "/games/$gameId/system-status", title: "系统状态" },
    ],
  },
];

/** Where a game opens while there is no home page (首页 arrives with step 6). */
export const GAME_START: NavPage["to"] = "/games/$gameId/system-status";

/** The page a route belongs to: itself, or the list page above a detail page (`/items/$itemId` → 素材库). */
export const navPageOf = (fullPath: string): NavPage | undefined =>
  NAV_GROUPS.flatMap((group) => group.pages).find((page) => fullPath === page.to || fullPath.startsWith(`${page.to}/`));
