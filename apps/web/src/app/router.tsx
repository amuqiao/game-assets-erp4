// The route tree (ADR-0031 §2): code-based routes under `/games/$gameId/<page>`, each page's search parameters declared
// with zod. `/` and `/games/$gameId` lead to a page: the last game of this browser (else the first loaded game) and,
// until the home page exists, its system status.
import type { QueryClient } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Navigate,
  Outlet,
  type RouterHistory,
} from "@tanstack/react-router";
import { Alert, Result, Skeleton } from "antd";
import { errorTitle } from "../api/client.ts";
import { useGames } from "../api/queries/games.ts";
import { GameIntegrationPage } from "../pages/game-integration/page.tsx";
import { integrationSearch } from "../pages/game-integration/search.ts";
import { SystemStatusPage } from "../pages/system-status/page.tsx";
import { GAME_START } from "./nav.ts";
import { readLastGame } from "./preferences.ts";
import { GameShell } from "./shell.tsx";

const rootRoute = createRootRouteWithContext<{ readonly queryClient: QueryClient }>()({
  component: Outlet,
  errorComponent: ({ error }) => <Result status="error" title="页面出错" subTitle={errorTitle(error)} />,
  notFoundComponent: () => <Result status="404" title="没有这个页面" />,
});

function StartRedirect() {
  const games = useGames();
  if (games.isPending) return <Skeleton active style={{ padding: 24 }} />;
  if (games.isError) return <Alert type="error" showIcon title={errorTitle(games.error)} style={{ margin: 24 }} />;
  const last = readLastGame();
  const game = games.data.items.find((entry) => entry.id === last) ?? games.data.items[0];
  if (game === undefined) return <Result status="404" title="api 没有加载任何游戏" />;
  return <Navigate to={GAME_START} params={{ gameId: game.id }} replace />;
}

const startRoute = createRoute({ getParentRoute: () => rootRoute, path: "/", component: StartRedirect });

const gameRoute = createRoute({ getParentRoute: () => rootRoute, path: "/games/$gameId", component: GameShell });

const gameStartRoute = createRoute({
  getParentRoute: () => gameRoute,
  path: "/",
  component: () => {
    const { gameId } = gameStartRoute.useParams();
    return <Navigate to={GAME_START} params={{ gameId }} replace />;
  },
});

const systemStatusRoute = createRoute({
  getParentRoute: () => gameRoute,
  path: "system-status",
  component: SystemStatusPage,
});

const integrationRoute = createRoute({
  getParentRoute: () => gameRoute,
  path: "integration",
  validateSearch: integrationSearch,
  component: GameIntegrationPage,
});

const routeTree = rootRoute.addChildren([
  startRoute,
  gameRoute.addChildren([gameStartRoute, systemStatusRoute, integrationRoute]),
]);

export function createAppRouter(queryClient: QueryClient, history?: RouterHistory) {
  return createRouter({ routeTree, context: { queryClient }, ...(history ? { history } : {}) });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
