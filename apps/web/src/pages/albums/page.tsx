// 册 (ADR-0036 §2, list template): one page of albums (A1) with their state, slots and fill; clicking a row opens the
// album in the editor (ADR-0034 §2 exception: no drawer). Minimal until M3 F3 brings filters, cards, new, copy and
// delete.
import { getRouteApi } from "@tanstack/react-router";
import { Alert, Typography } from "antd";
import { errorTitle } from "../../api/client.ts";
import { type AlbumRow, useAlbums } from "../../api/queries/albums.ts";
import { type ListColumn, ListTable } from "../../components/list-table.tsx";
import { PageContainer } from "../../components/page-container.tsx";
import { DictTag } from "../../components/status-tag.tsx";
import { ALBUM_STATE } from "../../dicts/index.ts";
import { formatAbsolute, formatNumber, formatRelative } from "../../lib/format.ts";
import { PAGE_SIZE } from "./search.ts";

const route = getRouteApi("/games/$gameId/albums");

export function AlbumsPage() {
  const { gameId } = route.useParams();
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const page = search.page ?? 1;
  const albums = useAlbums(gameId, { page, page_size: PAGE_SIZE, sort: ["-updated_at"] });
  const now = Date.now();
  const columns: ListColumn<AlbumRow>[] = [
    { key: "name", title: "名称", render: (_, row) => <Typography.Text strong>{row.name}</Typography.Text> },
    { key: "state", title: "状态", nowrap: true, render: (_, row) => <DictTag dict={ALBUM_STATE} value={row.state} /> },
    { key: "slots", title: "册位数", nowrap: true, render: (_, row) => formatNumber(row.slot_count) },
    {
      key: "fill",
      title: "填充",
      nowrap: true,
      render: (_, row) => `${formatNumber(row.fill.filled_count)} / ${formatNumber(row.fill.cell_count)}`,
    },
    {
      key: "updated_at",
      title: "更新时间",
      nowrap: true,
      render: (_, row) => <span title={formatAbsolute(row.updated_at)}>{formatRelative(row.updated_at, now)}</span>,
    },
  ];
  return (
    <PageContainer title="册">
      {albums.isError ? (
        <Alert type="error" showIcon title={errorTitle(albums.error)} />
      ) : (
        <ListTable
          dataSource={albums.data?.items ?? []}
          total={albums.data?.total ?? 0}
          loading={albums.isFetching}
          columns={columns}
          rowKey={(row) => row.id}
          widthKey={`${gameId}:albums`}
          page={{
            current: page,
            pageSize: PAGE_SIZE,
            onChange: (next) => void navigate({ search: { page: next } }),
          }}
          onRowClick={(row) =>
            void navigate({ to: "/games/$gameId/albums/$albumId", params: { gameId, albumId: row.id } })
          }
        />
      )}
    </PageContainer>
  );
}
