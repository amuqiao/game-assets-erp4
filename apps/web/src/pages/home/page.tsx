// 首页（ADR-0036 §2，卡片块页）：待处理——未处理的失败 Job（J1 `handled=false`）、未填满的草稿册（A1）、配置问题（Y2）
// 与暂停的定时（S1 `state=PAUSED`）各有多少，每项链接到列出它们的列表，为零的行不显示；进行中（未结束的根 Job，2 秒轮询）；
// 最近产出（`items:search` 按创建时间）；快捷生产（预设，点开预填新建生产）；继续上次的册（本机最近打开的册）。各块独立
// 加载，空块折成一行；块里只放链接，不放统计（ADR-0040 §3）。
import { getRouteApi, Link } from "@tanstack/react-router";
import { Alert, Card, Col, Flex, Row, Skeleton, Typography, theme } from "antd";
import { type ReactNode, useMemo } from "react";
import { errorTitle } from "../../api/client.ts";
import { type AlbumListQuery, useAlbums } from "../../api/queries/albums.ts";
import { useConfigIssues } from "../../api/queries/config-issues.ts";
import { useGameRetirements } from "../../api/queries/game-retirements.ts";
import { useJobTypes, usePresets, useProducts } from "../../api/queries/games.ts";
import { useItemSearch } from "../../api/queries/items.ts";
import { type Job, type JobListQuery, useJobs } from "../../api/queries/jobs.ts";
import { type ScheduleListQuery, useScheduleList } from "../../api/queries/schedules.ts";
import { readRecentAlbums } from "../../app/recent-albums.ts";
import { ItemThumb } from "../../components/item/item-thumb.tsx";
import { PageContainer } from "../../components/page-container.tsx";
import { DictTag } from "../../components/status-tag.tsx";
import { JOB_STATE } from "../../dicts/index.ts";
import { formatAbsolute, formatRelative } from "../../lib/format.ts";

const route = getRouteApi("/games/$gameId/");

const RUNNING_QUERY: JobListQuery = {
  state: ["QUEUED", "RUNNING"],
  root_only: true,
  sort: ["-created_at"],
  page_size: 5,
};
// 待处理只读总数（`page_size=1`，ADR-0040 §3）。
const UNHANDLED_FAILED: JobListQuery = { state: ["FAILED"], handled: false, root_only: true, page_size: 1 };
const UNFILLED_DRAFTS: AlbumListQuery = { state: ["DRAFT"], filled: false, page_size: 1 };
const PAUSED: ScheduleListQuery = { state: ["PAUSED"], page_size: 1 };
const RECENT_ITEMS = 12;

/** One block: its title and a link to everything; folded to one line when empty. */
function Block({
  title,
  loading,
  error,
  empty,
  more,
  children,
}: {
  readonly title: string;
  readonly loading: boolean;
  readonly error: unknown;
  /** The one line an empty block folds to; null when there is content. */
  readonly empty: string | null;
  readonly more?: ReactNode;
  readonly children: ReactNode;
}) {
  if (empty !== null && !loading && !error)
    return (
      <Card size="small" aria-label={title}>
        <Flex gap="small" align="center">
          <Typography.Text strong>{title}</Typography.Text>
          <Typography.Text type="secondary" style={{ flex: 1 }}>
            {empty}
          </Typography.Text>
          {more}
        </Flex>
      </Card>
    );
  return (
    <Card size="small" title={title} extra={more} aria-label={title}>
      {error ? (
        <Alert type="error" showIcon title={errorTitle(error)} />
      ) : loading ? (
        <Skeleton active paragraph={{ rows: 2 }} />
      ) : (
        children
      )}
    </Card>
  );
}

function JobList({
  gameId,
  jobs,
  now,
}: {
  readonly gameId: string;
  readonly jobs: readonly Job[];
  readonly now: number;
}) {
  const jobTypes = useJobTypes(gameId);
  const { token } = theme.useToken();
  return (
    <Flex vertical>
      {jobs.map((job) => (
        <Flex
          key={job.id}
          justify="space-between"
          align="center"
          gap="small"
          style={{ padding: `${token.paddingXS}px 0`, borderBottom: `1px solid ${token.colorSplit}` }}
        >
          <Link to="/games/$gameId/jobs" params={{ gameId }} search={{ open: `job:${job.id}` }}>
            {jobTypes.data?.items.find((t) => t.type === job.type)?.title ?? job.type}
          </Link>
          <Flex gap="small" align="center">
            {job.failure ? <Typography.Text type="secondary">{job.failure.title}</Typography.Text> : null}
            <DictTag dict={JOB_STATE} value={job.state} />
            <Typography.Text type="secondary" title={formatAbsolute(job.created_at)}>
              {formatRelative(job.created_at, now)}
            </Typography.Text>
          </Flex>
        </Flex>
      ))}
    </Flex>
  );
}

/** One line per album: its name, a link into the editor, and what follows it. */
function AlbumLinks({
  gameId,
  albums,
}: {
  readonly gameId: string;
  readonly albums: readonly { readonly id: string; readonly name: string; readonly extra?: ReactNode }[];
}) {
  const { token } = theme.useToken();
  return (
    <Flex vertical>
      {albums.map((album) => (
        <Flex
          key={album.id}
          justify="space-between"
          align="center"
          gap="small"
          style={{ padding: `${token.paddingXS}px 0`, borderBottom: `1px solid ${token.colorSplit}` }}
        >
          <Link to="/games/$gameId/albums/$albumId" params={{ gameId, albumId: album.id }} search={{}}>
            {album.name}
          </Link>
          {album.extra}
        </Flex>
      ))}
    </Flex>
  );
}

/** 待处理的一行：是什么、有多少、在哪里列出。 */
interface PendingLine {
  readonly key: string;
  readonly count: number | undefined;
  readonly error: unknown;
  readonly link: ReactNode;
}

/** 待处理：四个数，各带链接；为零的行不显示，全为零时整块折成一行。 */
function Pending({ gameId }: { readonly gameId: string }) {
  const { token } = theme.useToken();
  const failed = useJobs(gameId, UNHANDLED_FAILED);
  const drafts = useAlbums(gameId, UNFILLED_DRAFTS);
  const issues = useConfigIssues(gameId);
  const paused = useScheduleList(gameId, PAUSED);
  const lines: PendingLine[] = [
    {
      key: "failed",
      count: failed.data?.total,
      error: failed.error,
      link: (
        <Link to="/games/$gameId/jobs" params={{ gameId }} search={{ state: ["FAILED"], handled: false }}>
          未处理的失败 Job
        </Link>
      ),
    },
    {
      key: "drafts",
      count: drafts.data?.total,
      error: drafts.error,
      link: (
        <Link to="/games/$gameId/albums" params={{ gameId }} search={{ state: ["DRAFT"], filled: false }}>
          未填满的草稿册
        </Link>
      ),
    },
    {
      key: "issues",
      count: issues.data?.total,
      error: issues.error,
      link: (
        <Link to="/games/$gameId/integration" params={{ gameId }} search={{ tab: "config-issues" }}>
          配置问题
        </Link>
      ),
    },
    {
      key: "paused",
      count: paused.data?.total,
      error: paused.error,
      link: (
        <Link to="/games/$gameId/schedules" params={{ gameId }} search={{ state: ["PAUSED"] }}>
          暂停的定时
        </Link>
      ),
    },
  ];
  const loading = lines.some((line) => line.count === undefined && !line.error);
  const shown = lines.filter((line) => line.error || (line.count ?? 0) > 0);
  return (
    <Block title="待处理" loading={loading} error={null} empty={shown.length === 0 ? "没有待处理的事" : null}>
      <Flex vertical>
        {shown.map((line) => (
          <Flex
            key={line.key}
            justify="space-between"
            align="center"
            gap="small"
            style={{ padding: `${token.paddingXS}px 0`, borderBottom: `1px solid ${token.colorSplit}` }}
          >
            {line.link}
            {line.error ? (
              <Typography.Text type="danger">{errorTitle(line.error)}</Typography.Text>
            ) : (
              <Typography.Text strong>{line.count}</Typography.Text>
            )}
          </Flex>
        ))}
      </Flex>
    </Block>
  );
}

/** 待下线的游戏（ADR-0043 §8）：代码里不再声明、数据还在；列出各模块要清的量，确认用命令行。 */
function Retirements() {
  const retirements = useGameRetirements();
  const { token } = theme.useToken();
  return (
    <Block
      title="待下线的游戏"
      loading={retirements.isPending}
      error={retirements.error}
      empty={retirements.data?.total === 0 ? "没有待下线的游戏" : null}
    >
      <Flex vertical>
        {retirements.data?.items.map((game) => (
          <Flex
            key={game.game_id}
            vertical
            style={{ padding: `${token.paddingXS}px 0`, borderBottom: `1px solid ${token.colorSplit}` }}
          >
            <Typography.Text strong>
              {game.title}（{game.game_id}）
            </Typography.Text>
            <Typography.Text type="secondary">
              {game.modules.map((m) => `${m.module} ${m.rows} 行`).join("，")}
            </Typography.Text>
            <Typography.Text
              type="secondary"
              copyable={{ text: `erp4 games retire apply --game ${game.game_id} --confirm ${game.game_id}` }}
            >
              确认下线：erp4 games retire apply --game {game.game_id} --confirm {game.game_id}
            </Typography.Text>
          </Flex>
        ))}
      </Flex>
    </Block>
  );
}

export function HomePage() {
  const { gameId } = route.useParams();
  const { token } = theme.useToken();
  const running = useJobs(gameId, RUNNING_QUERY, true, true);
  const items = useItemSearch(gameId, { sort: ["-created_at"], page: 1, page_size: RECENT_ITEMS });
  const presets = usePresets(gameId);
  const products = useProducts(gameId);
  const recent = useMemo(() => readRecentAlbums(gameId), [gameId]);
  const now = Date.now();
  const total = (n: number | undefined) => (n === undefined ? "" : `（${n}）`);
  return (
    <PageContainer title="首页">
      <Row gutter={[token.marginMD, token.marginMD]}>
        <Col xs={24} lg={15} xl={16} order={2}>
          <Flex vertical gap="middle">
            <Block
              title="继续上次的册"
              more={
                recent.status === "ok" &&
                recent.value.length === 0 && (
                  <Link to="/games/$gameId/albums" params={{ gameId }}>
                    全部册
                  </Link>
                )
              }
              loading={false}
              error={recent.status === "discarded" ? new Error("本机记录的最近打开的册已损坏，已丢弃") : null}
              empty={recent.status === "ok" && recent.value.length > 0 ? null : "这台电脑还没有打开过册"}
            >
              <AlbumLinks gameId={gameId} albums={recent.status === "ok" ? recent.value : []} />
            </Block>
            <Block
              title="最近产出"
              loading={items.isPending}
              error={items.error}
              empty={items.data?.total === 0 ? "还没有产出的件" : null}
              more={
                <Link to="/games/$gameId/items" params={{ gameId }}>
                  素材库
                </Link>
              }
            >
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fill, minmax(112px, 1fr))",
                  gap: token.marginSM,
                }}
              >
                {items.data?.items.map((item) => (
                  <Link
                    key={item.id}
                    to="/games/$gameId/items"
                    params={{ gameId }}
                    search={{ product: item.product_id, open: `item:${item.id}` }}
                  >
                    <Flex vertical gap={6}>
                      <ItemThumb
                        gameId={gameId}
                        thumbnail={item.thumbnail}
                        product={products.data?.items.find((p) => p.id === item.product_id)}
                        alt={item.title}
                        size="cover"
                      />
                      <Typography.Text ellipsis={{ tooltip: item.title }}>{item.title}</Typography.Text>
                    </Flex>
                  </Link>
                ))}
              </div>
            </Block>
            <Block
              title="快捷生产"
              loading={presets.isPending}
              error={presets.error}
              empty={presets.data?.total === 0 ? "这个游戏没有预设" : null}
              more={
                <Link to="/games/$gameId/production/new" params={{ gameId }}>
                  新建生产
                </Link>
              }
            >
              <Flex gap="small" wrap>
                {presets.data?.items.map((preset) => (
                  <Link
                    key={preset.key}
                    to="/games/$gameId/production/new"
                    params={{ gameId }}
                    search={{ type: preset.job_type, preset: preset.key }}
                  >
                    <Card size="small" hoverable style={{ width: 220 }}>
                      <Flex vertical gap={2}>
                        <Typography.Text strong>{preset.title}</Typography.Text>
                        <Typography.Text type="secondary" ellipsis={{ tooltip: preset.description }}>
                          {preset.description}
                        </Typography.Text>
                      </Flex>
                    </Card>
                  </Link>
                ))}
              </Flex>
            </Block>
          </Flex>
        </Col>
        <Col xs={24} lg={9} xl={8} order={1}>
          <Flex vertical gap="middle">
            <Pending gameId={gameId} />
            <Block
              title={`进行中${total(running.data?.total)}`}
              loading={running.isPending}
              error={running.error}
              empty={running.data?.total === 0 ? "没有进行中的 Job" : null}
              more={
                <Link to="/games/$gameId/jobs" params={{ gameId }} search={{ state: ["QUEUED", "RUNNING"] }}>
                  全部
                </Link>
              }
            >
              <JobList gameId={gameId} jobs={running.data?.items ?? []} now={now} />
            </Block>
            <Retirements />
          </Flex>
        </Col>
      </Row>
    </PageContainer>
  );
}
