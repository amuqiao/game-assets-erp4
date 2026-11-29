// 首页 (ADR-0036 §2, card-block template), the production part (M2): 进行中 (unfinished root Jobs, polled every 2
// seconds), 最近产出 (the newest items, `items:search` by creation time), 快捷生产 (the presets, each opening 新建生产
// prefilled) and 最近失败 (failed root Jobs, J1 by state). Each block loads on its own; an empty block folds to one line.
// Blocks hold links only. The album part (M3): 未填满的草稿册 (A1: drafts not yet filled) and 继续上次的册 (the albums this
// browser opened last). 待处理's configuration problems and paused schedules arrive with M5.
import { getRouteApi, Link } from "@tanstack/react-router";
import { Alert, Card, Flex, Skeleton, Typography, theme } from "antd";
import { type ReactNode, useMemo } from "react";
import { errorTitle } from "../../api/client.ts";
import { type AlbumListQuery, useAlbums } from "../../api/queries/albums.ts";
import { useJobTypes, usePresets, useProducts } from "../../api/queries/games.ts";
import { useItemSearch } from "../../api/queries/items.ts";
import { type Job, type JobListQuery, useJobs } from "../../api/queries/jobs.ts";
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
const FAILED_QUERY: JobListQuery = { state: ["FAILED"], root_only: true, sort: ["-created_at"], page_size: 5 };
const RECENT_ITEMS = 12;
const UNFILLED_DRAFTS: AlbumListQuery = { state: ["DRAFT"], filled: false, sort: ["-updated_at"], page_size: 5 };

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
          <Typography.Text type="secondary">{empty}</Typography.Text>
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

export function HomePage() {
  const { gameId } = route.useParams();
  const { token } = theme.useToken();
  const running = useJobs(gameId, RUNNING_QUERY, true, true);
  const failed = useJobs(gameId, FAILED_QUERY);
  const items = useItemSearch(gameId, { sort: ["-created_at"], page: 1, page_size: RECENT_ITEMS });
  const presets = usePresets(gameId);
  const products = useProducts(gameId);
  const drafts = useAlbums(gameId, UNFILLED_DRAFTS);
  const recent = useMemo(() => readRecentAlbums(gameId), [gameId]);
  const now = Date.now();
  const total = (n: number | undefined) => (n === undefined ? "" : `（${n}）`);
  return (
    <PageContainer title="首页">
      <Flex vertical gap="middle" style={{ maxWidth: 1080 }}>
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
        <Block
          title={`最近失败${total(failed.data?.total)}`}
          loading={failed.isPending}
          error={failed.error}
          empty={failed.data?.total === 0 ? "没有失败的 Job" : null}
          more={
            <Link to="/games/$gameId/jobs" params={{ gameId }} search={{ state: ["FAILED"] }}>
              全部
            </Link>
          }
        >
          <JobList gameId={gameId} jobs={failed.data?.items ?? []} now={now} />
        </Block>
        <Block
          title={`未填满的草稿册${total(drafts.data?.total)}`}
          loading={drafts.isPending}
          error={drafts.error}
          empty={drafts.data?.total === 0 ? "没有未填满的草稿册" : null}
          more={
            <Link to="/games/$gameId/albums" params={{ gameId }} search={{ state: ["DRAFT"], filled: false }}>
              全部
            </Link>
          }
        >
          <AlbumLinks
            gameId={gameId}
            albums={(drafts.data?.items ?? []).map((row) => ({
              id: row.id,
              name: row.name,
              extra: (
                <Typography.Text type="secondary">
                  已填 {row.fill.filled_count} / {row.fill.cell_count}
                </Typography.Text>
              ),
            }))}
          />
        </Block>
        <Block
          title="继续上次的册"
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
              gridTemplateColumns: "repeat(auto-fill, minmax(96px, 1fr))",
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
                <Flex vertical gap={4}>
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
    </PageContainer>
  );
}
