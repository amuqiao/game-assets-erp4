import {
  CheckOutlined,
  FolderOpenOutlined,
  InfoCircleOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  StarFilled,
  StarOutlined,
  SwapOutlined,
} from "@ant-design/icons";
import { Link } from "@tanstack/react-router";
import { Button, Empty, Tooltip } from "antd";
import { useState } from "react";
import { Waveform } from "../../components/content/waveform.tsx";
import type { MatrixListen } from "./listen.ts";
import { durationLabel, type Row, type Take, takeLabel } from "./review-grid.tsx";

export function ReviewInspector({
  gameId,
  row,
  active,
  listen,
  play,
  star,
  choose,
  clear,
  manage,
  cut,
  details,
  busy,
  expanded,
}: {
  readonly gameId: string;
  readonly row: Row;
  readonly active: Take | undefined;
  readonly listen: MatrixListen;
  readonly play: (list: Take[], from?: number, label?: string) => void;
  readonly star: (id: string) => void;
  readonly choose: (take: Take) => void;
  readonly clear: () => void;
  readonly cut: () => void;
  readonly manage: () => void;
  readonly details: () => void;
  readonly busy: boolean;
  readonly expanded: boolean;
}) {
  const [pin, setPin] = useState<string>();
  const [pair, setPair] = useState<{ a: string; b: string }>();
  const { cue, all } = row;
  const selected = all.find((t) => t.id === row.selected);
  const a = all.find((t) => t.id === pin) ?? selected;
  const b = pair && pair.a === a?.id && active === a ? all.find((t) => t.id === pair.b) : active;
  const item = active?.item;
  const chosen = selected === active;
  const decision = !active?.eligible
    ? "仅供试听，不可选用"
    : chosen
      ? "已选用 · 撤销"
      : selected
        ? "替换这一声"
        : "选用这一声";
  const { state, current, time } = listen;
  const progress = state.duration && current?.id === active?.id ? time / state.duration : 0;
  const attrs = item?.attributes;
  const recommended = cue.recommended_max_duration_ms;
  return (
    <aside className={expanded ? "expanded" : ""} aria-label="当前声音">
      <div className="detailTop">
        <div>
          <div className="sup">
            {cue.group} · {cue.trigger}
          </div>
          <h2>{cue.name}</h2>
        </div>
        <Button type="text" aria-label="声音设计" icon={<InfoCircleOutlined />} onClick={details}>
          声音设计
        </Button>
      </div>
      <div className="purpose">{cue.purpose}</div>
      {item && active && attrs ? (
        <>
          <div className="take">
            <div className="takeTop">
              <span>{takeLabel(active)}</span>
              <Tooltip title={active.starred ? "取消收藏" : "收藏这一声"}>
                <Button
                  aria-label={(active.starred ? "取消收藏 " : "收藏 ") + item.title}
                  aria-pressed={active.starred}
                  disabled={busy}
                  type="text"
                  icon={active.starred ? <StarFilled className="gold" /> : <StarOutlined />}
                  onClick={() => star(item.id)}
                />
              </Tooltip>
            </div>
            <strong className="soundName">{item.title}</strong>
            {active.peaks && (
              <Waveform peaks={active.peaks} height="100%" progress={progress} onSeek={(t) => play([active], t)} />
            )}
            <div className="facts">
              {typeof attrs.duration_ms === "number" && <span>{durationLabel(attrs.duration_ms)}</span>}
              {recommended !== undefined &&
                typeof attrs.duration_ms === "number" &&
                attrs.duration_ms > recommended && (
                  <span className="warn">超过建议 {recommended} ms，建议复听连发</span>
                )}
              {typeof attrs.loudness_lufs === "number" && <span>{attrs.loudness_lufs} LUFS</span>}
              {typeof attrs.sample_rate === "number" && <span>{attrs.sample_rate / 1000} kHz</span>}
            </div>
            <div className="decision">
              <Button
                type={chosen ? "default" : "primary"}
                aria-label={chosen ? "撤销选用" : decision}
                disabled={busy || (!active.eligible && !chosen)}
                icon={chosen ? <CheckOutlined /> : selected ? <SwapOutlined /> : <PlusOutlined />}
                onClick={() => (chosen ? clear() : choose(active))}
              >
                {chosen ? "已选用 · 撤销" : decision}
              </Button>
              <Link to="/games/$gameId/items/$itemId" params={{ gameId, itemId: item.id }}>
                <FolderOpenOutlined /> 素材件
              </Link>
            </div>
          </div>
          <Button block disabled={busy} onClick={cut}>
            选段与规整
          </Button>
          <div className="compareTitle">
            <b>对比试听</b>
            <Button
              type="link"
              size="small"
              disabled={a === active}
              onClick={() => {
                setPin(active.id);
                setPair(undefined);
              }}
            >
              设当前为 A
            </Button>
          </div>
          <div className="ab">
            <Button
              disabled={!a?.item}
              onClick={() => {
                if (a && b) {
                  setPair({ a: a.id, b: b.id });
                  play([a]);
                }
              }}
            >
              <b>A</b>
              <span>{a ? takeLabel(a) : "未指定"}</span>
            </Button>
            <Button
              aria-label="A → B 连听"
              disabled={!a?.item || !b?.item || a === b}
              onClick={() => {
                if (a && b) {
                  setPair({ a: a.id, b: b.id });
                  play([a, b], 0, "A → B");
                }
              }}
            >
              <b>A → B</b> 连听
            </Button>
          </div>
          <div className="hint">
            {a === b ? "点另一个版本作为 B" : a && b ? `B · ${takeLabel(b)}` : "先固定 A，再点另一个版本作为 B"}
          </div>
          <div className="reference">
            <div>
              <b>本动作已选</b>
              {selected && !chosen && (
                <Button size="small" type="link" disabled={busy} aria-label="撤销选用" onClick={clear}>
                  撤销
                </Button>
              )}
            </div>
            {selected ? (
              <Button
                type="text"
                disabled={!selected.item}
                icon={<PlayCircleOutlined />}
                onClick={() => play([selected])}
              >
                {takeLabel(selected)}
              </Button>
            ) : (
              <span>沿用游戏当前声音</span>
            )}
          </div>
        </>
      ) : (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={active ? "候选素材尚未读取" : "此动作还没有声音"} />
      )}
      <Button block aria-label="管理候选" icon={<FolderOpenOutlined />} onClick={manage}>
        管理候选
      </Button>
    </aside>
  );
}
