// An item's 「试玩」 (ADR-0029 §1, ADR-0032 §2 `PlayHost`), shared by 件详情, 素材库卡片, 册编辑's selected cell and Job 产出:
// enabled by the item's `actions.play` and a PLAY player of its product; a click creates a 2-hour PLAY share (the page's
// `usePlaySession`) and opens it in a dialog. With several PLAY players it is a split button: the main button opens the
// default (first declared), the arrow lists all of them. The dialog's title names the player of the share
// (`share.player_id`), so it cannot disagree with what was opened.
import { DownOutlined, PlayCircleOutlined } from "@ant-design/icons";
import type { components } from "@erp4/api-types";
import { App, Button, Dropdown, Modal, Space, Tooltip } from "antd";
import type { PlaySession } from "../../api/queries/play.ts";
import { lanOf, PlayHost } from "./play-host.tsx";

export interface PlayButtonProps {
  readonly item: { readonly id: string; readonly title: string };
  /** The item's `actions.play`. */
  readonly action: components["schemas"]["ActionState"];
  readonly session: PlaySession;
  readonly size?: "small" | "middle";
}

export function PlayButton({ item, action, session, size }: PlayButtonProps) {
  const { message } = App.useApp();
  const { player, players, share } = session;
  // 产品根本没有试玩器时不显示按钮（永久不可用的动作不占位）；其余不能试玩的原因照常置灰并提示（ADR-0034 §2）。
  if (!action.allowed && action.reason_code === "PRODUCT_HAS_NO_PLAYER") return null;
  let reason: string | null = null;
  if (!action.allowed) reason = action.reason ?? "当前不能试玩";
  else if (session.playersError !== null) reason = session.playersError;
  else if (player === null) reason = "试玩器列表里没有这个产品的试玩器";
  const open = (playerId?: string) => session.start(item.id, (title) => void message.error(title), playerId);
  const several = players.length > 1;
  const playerTitle = share === null ? undefined : players.find((p) => p.id === share.player_id)?.title;
  const named = several && playerTitle !== undefined;
  return (
    <>
      <Tooltip title={reason}>
        {/* A disabled button gets no pointer events, so the tooltip sits on a wrapper around the whole group. */}
        <span>
          <Space.Compact>
            <Button
              icon={<PlayCircleOutlined />}
              size={size}
              disabled={reason !== null || session.loading}
              loading={reason === null && session.loading}
              onClick={() => open()}
            >
              试玩
            </Button>
            {several ? (
              <Dropdown
                trigger={["click"]}
                disabled={reason !== null || session.loading}
                menu={{
                  items: players.map((p, index) => ({
                    key: p.id,
                    label: index === 0 ? `${p.title}（默认）` : p.title,
                  })),
                  onClick: ({ key }) => open(key),
                }}
              >
                <Button
                  aria-label="打开方式"
                  icon={<DownOutlined />}
                  size={size}
                  disabled={reason !== null || session.loading}
                />
              </Dropdown>
            ) : null}
          </Space.Compact>
        </span>
      </Tooltip>
      {share === null ? null : (
        <Modal
          open
          title={named ? `试玩：${item.title}（${playerTitle}）` : `试玩：${item.title}`}
          width={880}
          footer={null}
          onCancel={session.close}
          destroyOnHidden
        >
          <PlayHost
            src={share.play_url}
            title={named ? `试玩器：${playerTitle}：${item.title}` : `试玩器：${item.title}`}
            until="READY"
            lan={lanOf(share, session.status)}
          />
        </Modal>
      )}
    </>
  );
}
