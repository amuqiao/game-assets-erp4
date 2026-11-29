// The route tree (ADR-0031 §2): code-based routes under `/games/$gameId/<page>`, each page's search parameters declared
// with zod and parsed strictly — a malformed or unknown parameter is an error page with 「清除参数」, never a silent
// fallback (roadmap M2 技术自裁). `/` and `/games/$gameId` lead to a page: the last game of this browser (else the first
// loaded game) and, until the home page exists, its system status.
import type { QueryClient } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Navigate,
  Outlet,
  type RouterHistory,
  SearchParamError,
  useRouter,
} from "@tanstack/react-router";
import { Alert, Button, Result, Skeleton } from "antd";
import { errorTitle } from "../api/client.ts";
import { useGames } from "../api/queries/games.ts";
import { GameIntegrationPage } from "../pages/game-integration/page.tsx";
import { integrationSearch } from "../pages/game-integration/search.ts";
import { ItemPage } from "../pages/items/item-page.tsx";
import { ItemsPage } from "../pages/items/page.tsx";
import { itemPageSearch, itemsSearch } from "../pages/items/search.ts";
import { SystemStatusPage } from "../pages/system-status/page.tsx";
import { GAME_START } from "./nav.ts";
import { readLastGame } from "./preferences.ts";
import { GameShell } from "./shell.tsx";

/** The names of the parameters a search-parameter error is about (zod issues carry their paths). */
function badParameters(error: SearchParamError): string {
  const issues = (error.cause as { issues?: { path?: PropertyKey[]; code?: string; keys?: string[] }[] } | undefined)
    ?.issues;
  if (issues === undefined) return error.message;
  const names = issues.flatMap((issue) =>
    issue.code === "unrecognized_keys" ? (issue.keys ?? []) : [String(issue.path?.[0] ?? "?")],
  );
  return [...new Set(names)].join("、");
}

/** A page's error: bad search parameters get the way out (the same page without them); anything else its message. */
function PageError({ error }: { readonly error: unknown }) {
  const router = useRouter();
  if (error instanceof SearchParamError)
    return (
      <Result
        status="warning"
        title="网址参数不正确"
        subTitle={`无法识别的参数：${badParameters(error)}`}
        extra={
          <Button type="primary" onClick={() => router.history.push(router.state.location.pathname)}>
            清除参数
          </Button>
        }
      />
    );
  return <Result status="error" title="页面出错" subTitle={errorTitle(error)} />;
}

const rootRoute = createRootRouteWithContext<{ readonly queryClient: QueryClient }>()({
  component: Outlet,
  errorComponent: PageError,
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
  errorComponent: PageError,
  component: GameIntegrationPage,
});

const itemsRoute = createRoute({
  getParentRoute: () => gameRoute,
  path: "items",
  validateSearch: itemsSearch,
  errorComponent: PageError,
  component: ItemsPage,
});

const itemRoute = createRoute({
  getParentRoute: () => gameRoute,
  path: "items/$itemId",
  validateSearch: itemPageSearch,
  errorComponent: PageError,
  component: ItemPage,
});

const routeTree = rootRoute.addChildren([
  startRoute,
  gameRoute.addChildren([gameStartRoute, systemStatusRoute, integrationRoute, itemsRoute, itemRoute]),
]);

export function createAppRouter(queryClient: QueryClient, history?: RouterHistory) {
  return createRouter({ routeTree, context: { queryClient }, ...(history ? { history } : {}) });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
