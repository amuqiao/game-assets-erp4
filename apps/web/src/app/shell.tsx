// The game shell (ADR-0031 §1, ADR-0036 §1): top bar with the pixel G, 「GAERP」 and the game switcher (G1); the left
// navigation; the page area, which a page fills and scrolls in its own body (`PageContainer`). The game comes from the
// URL and is checked against the games the api has loaded. `n` anywhere (focus outside a text field, no dialog open)
// opens 新建生产 (ADR-0034 §5).
import { ExportOutlined, MenuOutlined } from "@ant-design/icons";
import { getRouteApi, Link, Outlet, useMatches, useNavigate } from "@tanstack/react-router";
import { Alert, Button, Drawer, Flex, Layout, Menu, Result, Select, Skeleton, Typography, theme } from "antd";
import { type ReactNode, useEffect, useState } from "react";
import { errorTitle } from "../api/client.ts";
import { type Game, useGames } from "../api/queries/games.ts";
import { studiosFor } from "../lib/studios.ts";
import { BrandMark } from "./brand-mark.tsx";
import { GAME_START, NAV_GROUPS, NAV_HOME, navPageOf } from "./nav.ts";
import { rememberGame } from "./preferences.ts";

const gameRoute = getRouteApi("/games/$gameId");

export function GameShell() {
  const { gameId } = gameRoute.useParams();
  const games = useGames();
  const [navOpen, setNavOpen] = useState(false);
  const { token } = theme.useToken();
  const current = games.data?.items.find((game) => game.id === gameId);

  useEffect(() => {
    if (current) rememberGame(current.id);
  }, [current]);
  useNewProductionKey(current?.id);

  let content: ReactNode;
  if (games.isPending) content = <Skeleton active style={{ padding: token.padding }} paragraph={{ rows: 8 }} />;
  else if (games.isError)
    content = <Alert type="error" showIcon title={errorTitle(games.error)} style={{ margin: token.padding }} />;
  else if (current === undefined)
    content = (
      <Result
        status="404"
        title={`游戏「${gameId}」未加载`}
        subTitle={games.data.items.length > 0 ? "从顶栏选择一个已加载的游戏。" : "api 没有加载任何游戏。"}
      />
    );
  // Keyed by the game: switching remounts the page, so no page state carries over into the other game.
  else content = <Outlet key={current.id} />;

  return (
    <Layout style={{ height: "100vh" }}>
      <Layout.Header
        style={{
          display: "flex",
          alignItems: "center",
          gap: "var(--workspace-header-gap, 24px)",
          borderBottom: `1px solid ${token.colorBorderSecondary}`,
        }}
      >
        {current && (
          <Button
            className="nav-trigger"
            aria-label="打开导航"
            aria-expanded={navOpen}
            type="text"
            icon={<MenuOutlined />}
            onClick={() => setNavOpen(true)}
          />
        )}
        <Flex align="center" gap="small" className="brand">
          <BrandMark size={22} />
          <Typography.Text strong style={{ fontSize: token.fontSizeHeading4, letterSpacing: 0.5 }}>
            GAERP
          </Typography.Text>
        </Flex>
        <GameSwitcher gameId={current?.id} games={games.data?.items} loading={games.isPending} />
      </Layout.Header>
      <Layout>
        {current && (
          <Drawer
            open={navOpen}
            placement="left"
            title="导航"
            size={256}
            destroyOnHidden
            onClose={() => setNavOpen(false)}
            styles={{ body: { padding: 0 } }}
          >
            <Navigation game={current} onChoose={() => setNavOpen(false)} />
          </Drawer>
        )}
        <Layout.Sider
          className="workspace-nav"
          width={180}
          style={{ borderRight: `1px solid ${token.colorBorderSecondary}`, overflow: "auto" }}
        >
          {current ? <Navigation game={current} /> : null}
        </Layout.Sider>
        <Layout.Content style={{ display: "flex", flexDirection: "column", minWidth: 0, overflow: "hidden" }}>
          {content}
        </Layout.Content>
      </Layout>
    </Layout>
  );
}

/** Switching keeps the page: the same page of the other game, without the open object (it belongs to this game). */
function GameSwitcher({
  gameId,
  games,
  loading,
}: {
  readonly gameId: string | undefined;
  readonly games: readonly Game[] | undefined;
  readonly loading: boolean;
}) {
  const navigate = useNavigate();
  const page = useNavPage();
  return (
    <Select
      aria-label="切换游戏"
      style={{ minWidth: 180 }}
      loading={loading}
      placeholder="选择游戏"
      value={gameId ?? null}
      options={games?.map((game) => ({ value: game.id, label: game.title })) ?? []}
      onChange={(next: string) =>
        void navigate({
          to:
            page?.to === "/games/$gameId/audio" && !games?.find((g) => g.id === next)?.audio_design_revision
              ? GAME_START
              : (page?.to ?? GAME_START),
          params: { gameId: next },
        })
      }
    />
  );
}

function useNavPage() {
  const leaf = useMatches({ select: (matches) => matches.at(-1)?.fullPath });
  return leaf === undefined ? undefined : navPageOf(leaf);
}

function Navigation({ game, onChoose }: { readonly game: Game; readonly onChoose?: () => void }) {
  const gameId = game.id;
  const studios = studiosFor(gameId);
  const page = useNavPage();
  return (
    <nav aria-label="导航">
      <Menu
        mode="inline"
        inlineIndent={14}
        {...(onChoose ? { onClick: onChoose } : {})}
        selectedKeys={page ? [page.to] : []}
        style={{ borderInlineEnd: "none", paddingBlock: 8 }}
        items={[
          {
            key: NAV_HOME.to,
            icon: <NAV_HOME.icon />,
            label: (
              <Link to={NAV_HOME.to} params={{ gameId }}>
                {NAV_HOME.title}
              </Link>
            ),
          },
          ...NAV_GROUPS.map((group) => ({
            key: group.title,
            label: group.title,
            type: "group" as const,
            children: group.pages
              .filter((entry) => entry.to !== "/games/$gameId/audio" || game.audio_design_revision !== undefined)
              .filter((entry) => entry.to !== "/games/$gameId/studios" || studios.length > 0)
              .flatMap((entry) => [
                {
                  key: entry.to,
                  icon: <entry.icon />,
                  label: (
                    <Link to={entry.to} params={{ gameId }}>
                      {entry.title}
                    </Link>
                  ),
                },
                ...(entry.to === "/games/$gameId/studios"
                  ? studios.map((studio) => ({
                      key: studio.base,
                      icon: <ExportOutlined />,
                      label: (
                        <a href={studio.base + "index.html"} target="_blank" rel="noopener">
                          {studio.title}
                        </a>
                      ),
                    }))
                  : []),
              ]),
          })),
        ]}
      />
    </nav>
  );
}

/** Whether a key press belongs to something being typed into or to an open dialog. */
const typingOrDialog = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    target.closest("input, textarea, select, [role=combobox]") !== null ||
    document.querySelector(".ant-modal-wrap, .ant-drawer-open") !== null);

/** `n` opens 新建生产 (ADR-0034 §5). */
function useNewProductionKey(gameId: string | undefined) {
  const navigate = useNavigate();
  useEffect(() => {
    if (gameId === undefined) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "n" || event.metaKey || event.ctrlKey || event.altKey || typingOrDialog(event.target)) return;
      event.preventDefault();
      void navigate({ to: "/games/$gameId/production/new", params: { gameId } });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [gameId, navigate]);
}
