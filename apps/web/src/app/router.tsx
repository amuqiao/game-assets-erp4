// The route tree (ADR-0031 §2): code-based routes under `/games/$gameId/<page>`, each page's search parameters declared
// with zod and parsed strictly — a malformed or unknown parameter is an error page with 「清除参数」, never a silent
// fallback (roadmap M2 技术自裁). `/` leads to the last game of this browser (else the first loaded game); a game opens
// on its home page.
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
import { AlbumEditorPage } from "../pages/album-editor/page.tsx";
import { albumEditorSearch } from "../pages/album-editor/search.ts";
import { AlbumsPage } from "../pages/albums/page.tsx";
import { albumsSearch } from "../pages/albums/search.ts";
import { AudioWorkspacePage } from "../pages/audio/page.tsx";
import { AuditRecordsPage } from "../pages/audit-records/page.tsx";
import { auditSearch } from "../pages/audit-records/search.ts";
import { GameIntegrationPage } from "../pages/game-integration/page.tsx";
import { integrationSearch } from "../pages/game-integration/search.ts";
import { HomePage } from "../pages/home/page.tsx";
import { ItemPage } from "../pages/items/item-page.tsx";
import { ItemReportPage } from "../pages/items/item-report.tsx";
import { ItemsPage } from "../pages/items/page.tsx";
import { itemPageSearch, itemReportSearch, itemsSearch } from "../pages/items/search.ts";
import { JobPage } from "../pages/jobs/job-page.tsx";
import { JobsPage } from "../pages/jobs/page.tsx";
import { jobPageSearch, jobsSearch } from "../pages/jobs/search.ts";
import { OperatorsPage } from "../pages/operators/page.tsx";
import { PlaySharesPage } from "../pages/play-shares/page.tsx";
import { playSharesSearch } from "../pages/play-shares/search.ts";
import { NewProductionPage } from "../pages/production-new/page.tsx";
import { newProductionSearch } from "../pages/production-new/search.ts";
import { ProductsPage } from "../pages/products/page.tsx";
import { productsSearch } from "../pages/products/search.ts";
import { SchedulesPage } from "../pages/schedules/page.tsx";
import { SchedulePage } from "../pages/schedules/schedule-page.tsx";
import { schedulePageSearch, schedulesSearch } from "../pages/schedules/search.ts";
import { StudiosPage } from "../pages/studios/page.tsx";
import { SystemStatusPage } from "../pages/system-status/page.tsx";
import { TrashPage } from "../pages/trash/page.tsx";
import { trashSearch } from "../pages/trash/search.ts";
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

const homeRoute = createRoute({ getParentRoute: () => gameRoute, path: "/", component: HomePage });

const newProductionRoute = createRoute({
  getParentRoute: () => gameRoute,
  path: "production/new",
  validateSearch: newProductionSearch,
  errorComponent: PageError,
  component: NewProductionPage,
});

const jobsRoute = createRoute({
  getParentRoute: () => gameRoute,
  path: "jobs",
  validateSearch: jobsSearch,
  errorComponent: PageError,
  component: JobsPage,
});

const jobRoute = createRoute({
  getParentRoute: () => gameRoute,
  path: "jobs/$jobId",
  validateSearch: jobPageSearch,
  errorComponent: PageError,
  component: JobPage,
});

const productsRoute = createRoute({
  getParentRoute: () => gameRoute,
  path: "products",
  validateSearch: productsSearch,
  errorComponent: PageError,
  component: ProductsPage,
});

const operatorsRoute = createRoute({
  getParentRoute: () => gameRoute,
  path: "operators",
  component: OperatorsPage,
});

const playSharesRoute = createRoute({
  getParentRoute: () => gameRoute,
  path: "play-shares",
  validateSearch: playSharesSearch,
  errorComponent: PageError,
  component: PlaySharesPage,
});

const auditRecordsRoute = createRoute({
  getParentRoute: () => gameRoute,
  path: "audit-records",
  validateSearch: auditSearch,
  errorComponent: PageError,
  component: AuditRecordsPage,
});

const systemStatusRoute = createRoute({
  getParentRoute: () => gameRoute,
  path: "system-status",
  component: SystemStatusPage,
});

const audioWorkspaceRoute = createRoute({
  getParentRoute: () => gameRoute,
  path: "audio",
  component: AudioWorkspacePage,
});
const studiosRoute = createRoute({ getParentRoute: () => gameRoute, path: "studios", component: StudiosPage });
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

const itemReportRoute = createRoute({
  getParentRoute: () => gameRoute,
  path: "items/$itemId/report",
  validateSearch: itemReportSearch,
  errorComponent: PageError,
  component: ItemReportPage,
});

const albumsRoute = createRoute({
  getParentRoute: () => gameRoute,
  path: "albums",
  validateSearch: albumsSearch,
  errorComponent: PageError,
  component: AlbumsPage,
});

const albumEditorRoute = createRoute({
  getParentRoute: () => gameRoute,
  path: "albums/$albumId",
  validateSearch: albumEditorSearch,
  errorComponent: PageError,
  component: AlbumEditorPage,
});

const schedulesRoute = createRoute({
  getParentRoute: () => gameRoute,
  path: "schedules",
  validateSearch: schedulesSearch,
  errorComponent: PageError,
  component: SchedulesPage,
});

const scheduleRoute = createRoute({
  getParentRoute: () => gameRoute,
  path: "schedules/$scheduleId",
  validateSearch: schedulePageSearch,
  errorComponent: PageError,
  component: SchedulePage,
});

const trashRoute = createRoute({
  getParentRoute: () => gameRoute,
  path: "trash",
  validateSearch: trashSearch,
  errorComponent: PageError,
  component: TrashPage,
});

const routeTree = rootRoute.addChildren([
  startRoute,
  gameRoute.addChildren([
    homeRoute,
    newProductionRoute,
    jobsRoute,
    jobRoute,
    itemsRoute,
    itemRoute,
    itemReportRoute,
    albumsRoute,
    albumEditorRoute,
    productsRoute,
    operatorsRoute,
    studiosRoute,
    audioWorkspaceRoute,
    integrationRoute,
    playSharesRoute,
    auditRecordsRoute,
    systemStatusRoute,
    schedulesRoute,
    scheduleRoute,
    trashRoute,
  ]),
]);

export function createAppRouter(queryClient: QueryClient, history?: RouterHistory) {
  return createRouter({ routeTree, context: { queryClient }, ...(history ? { history } : {}) });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
