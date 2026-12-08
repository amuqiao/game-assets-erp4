// The item's 「试玩」 and 「原件 · 图」 (ADR-0029 §3–§5, ADR-0036 §2 件详情). 试玩 is the shared play button (a 2-hour PLAY
// share opened in a dialog, `PlayButton` of `components/play/play-host-button.tsx`). The picture is the product's PREVIEW player drawing the
// item from a short PREVIEW share, reused per item × player while it lasts.
import { Alert, Skeleton } from "antd";
import { errorTitle } from "../../api/client.ts";
import type { Item, ItemRow } from "../../api/queries/items.ts";
import { usePlaySession, usePreviewShare } from "../../api/queries/play.ts";
import { PlayHost } from "../../components/play/play-host.tsx";
import { PlayButton as SharedPlayButton } from "../../components/play/play-host-button.tsx";

/** 「试玩」 of the item: enabled or disabled by `actions.play`, the reason on hover. */
export function PlayButton({ gameId, item }: { readonly gameId: string; readonly item: Item }) {
  const session = usePlaySession(gameId, item.product_id);
  return <SharedPlayButton item={item} action={item.actions.play} session={session} />;
}

/** 件卡片上的「试玩」（素材库卡片视图）：同一个按钮的小号，按行的 `actions.play`。 */
export function CardPlayButton({ gameId, row }: { readonly gameId: string; readonly row: ItemRow }) {
  const session = usePlaySession(gameId, row.product_id);
  return <SharedPlayButton item={row} action={row.actions.play} session={session} size="small" />;
}

/** 「原件 · 图」: the PREVIEW player drawing the item. */
export function PreviewPicture({
  gameId,
  item,
  playerId,
  maxHeight,
}: {
  readonly gameId: string;
  readonly item: Item;
  readonly playerId: string;
  readonly maxHeight?: number;
}) {
  const share = usePreviewShare(gameId, item.id, playerId);
  if (share.isPending) return <Skeleton active paragraph={{ rows: 4 }} />;
  if (share.isError) return <Alert type="error" showIcon title={errorTitle(share.error)} />;
  return (
    <PlayHost
      src={share.data.play_url}
      title={`预览：${item.title}`}
      until="PREVIEW_DONE"
      {...(maxHeight === undefined ? {} : { maxHeight })}
    />
  );
}
