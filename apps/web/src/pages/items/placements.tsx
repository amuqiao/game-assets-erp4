// An item's 所在册位 (ADR-0036 §2 件详情 · 关系, ADR-0040 A18): the albums and slots it is placed in (deleted albums
// left out by the API), each a link that opens the album in the editor with the item's cell selected.
import { Link } from "@tanstack/react-router";
import { Alert, Flex, Skeleton, Typography, theme } from "antd";
import { errorTitle } from "../../api/client.ts";
import { useAlbumPlacements } from "../../api/queries/albums.ts";
import { DictTag } from "../../components/status-tag.tsx";
import { ALBUM_STATE } from "../../dicts/index.ts";

export function Placements({ gameId, itemId }: { readonly gameId: string; readonly itemId: string }) {
  const { token } = theme.useToken();
  const placements = useAlbumPlacements(gameId, itemId);
  if (placements.isPending) return <Skeleton active paragraph={{ rows: 1 }} />;
  if (placements.isError) return <Alert type="error" showIcon title={errorTitle(placements.error)} />;
  if (placements.data.items.length === 0) return <Typography.Text type="secondary">不在任何册里</Typography.Text>;
  return (
    <Flex vertical role="list" aria-label="所在册位">
      {placements.data.items.map((placement) => (
        <Flex
          key={placement.cell_id}
          role="listitem"
          gap="small"
          align="center"
          style={{ padding: `${token.paddingXS}px 0`, borderBottom: `1px solid ${token.colorSplit}` }}
        >
          <Link
            to="/games/$gameId/albums/$albumId"
            params={{ gameId, albumId: placement.album.id }}
            search={{ cell: placement.cell_id }}
          >
            {placement.album.name} · 第 {placement.slot_index + 1} 册位
          </Link>
          <DictTag dict={ALBUM_STATE} value={placement.album_state} />
        </Flex>
      ))}
    </Flex>
  );
}
