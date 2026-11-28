// The navigation (ADR-0036 §1), cut to the pages that exist. M1 builds two pages of 「设置」; the other groups and pages
// (首页, 生产, 素材, 编排, the rest of 设置) are omitted rather than shown disabled, and each appears with its page.
// The order inside a group follows ADR-0036 §1.
export interface NavPage {
  readonly to: "/games/$gameId/integration" | "/games/$gameId/system-status";
  readonly title: string;
}

export interface NavGroup {
  readonly title: string;
  readonly pages: readonly NavPage[];
}

export const NAV_GROUPS: readonly NavGroup[] = [
  {
    title: "设置",
    pages: [
      { to: "/games/$gameId/integration", title: "游戏接入" },
      { to: "/games/$gameId/system-status", title: "系统状态" },
    ],
  },
];

/** Where a game opens while there is no home page (首页 arrives in M2). */
export const GAME_START: NavPage["to"] = "/games/$gameId/system-status";

export const navPageOf = (fullPath: string): NavPage | undefined =>
  NAV_GROUPS.flatMap((group) => group.pages).find((page) => page.to === fullPath);
