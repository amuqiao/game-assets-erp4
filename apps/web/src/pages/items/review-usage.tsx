// 淘汰已采用素材的弹窗里，列出受影响的册，并让审核者决定是否把已发布的册一起撤回为草稿。

import type { UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Alert, Checkbox, Flex, Skeleton, Typography } from "antd";
import { errorTitle } from "../../api/client.ts";
import type { AffectedAlbum } from "../../api/queries/review-usage.ts";
import { DictTag } from "../../components/status-tag.tsx";
import { ALBUM_STATE } from "../../dicts/index.ts";

export const canWithdraw = (album: AffectedAlbum) => album.release?.withdraw.allowed === true;

export function ReviewUsage({
  gameId,
  usage,
  withdraw,
  disabled,
  onWithdraw,
}: {
  readonly gameId: string;
  readonly usage: UseQueryResult<AffectedAlbum[]>;
  readonly withdraw: boolean;
  readonly disabled: boolean;
  readonly onWithdraw: (checked: boolean) => void;
}) {
  if (usage.isPending) return <Skeleton active paragraph={{ rows: 2 }} />;
  if (usage.isError)
    return <Alert type="error" showIcon title="没能查出受影响的册" description={errorTitle(usage.error)} />;
  if (usage.data.length === 0) return <Typography.Text type="secondary">没有册用到它</Typography.Text>;
  const count = usage.data.filter(canWithdraw).length;
  return (
    <Flex vertical gap="small" role="region" aria-label="受影响的册">
      <Typography.Text>受影响的册（{usage.data.length}）</Typography.Text>
      <Flex vertical gap={4} style={{ maxHeight: 200, overflow: "auto" }}>
        {usage.data.map((album) => (
          <Flex key={album.id} gap="small" align="center" wrap>
            <Link to="/games/$gameId/albums/$albumId" params={{ gameId, albumId: album.id }} search={{}}>
              {album.name}
            </Link>
            <DictTag dict={ALBUM_STATE} value={album.state} />
            <Typography.Text type="secondary">{album.cellCount} 格</Typography.Text>
            {album.release && !album.release.withdraw.allowed ? (
              <Typography.Text type="warning">不能撤回：{album.release.withdraw.reason}</Typography.Text>
            ) : null}
          </Flex>
        ))}
      </Flex>
      {count > 0 ? (
        <div>
          <Checkbox checked={withdraw} disabled={disabled} onChange={(event) => onWithdraw(event.target.checked)}>
            同时把 {count} 本已发布的册撤回为草稿
          </Checkbox>
          <Typography.Paragraph type="secondary" style={{ margin: 0 }}>
            {withdraw
              ? "撤回后这次发布的下载链接失效，已下载的副本不受影响。"
              : "册保持发布，编辑页会标出其中未采用的素材。"}
          </Typography.Paragraph>
        </div>
      ) : null}
    </Flex>
  );
}
