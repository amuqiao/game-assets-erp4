import {
  CaretRightFilled,
  CheckCircleFilled,
  CheckOutlined,
  EditOutlined,
  ExclamationCircleOutlined,
  PlusOutlined,
  StarFilled,
} from "@ant-design/icons";
import { App, Tooltip } from "antd";
import { type CSSProperties, type KeyboardEvent, useEffect, useRef } from "react";
import type { AudioCue, Direction } from "../../api/queries/audio-workspace.ts";
import type { ItemRow } from "../../api/queries/items.ts";

export type Take = {
  id: string;
  no: number;
  direction: Direction;
  item: ItemRow | undefined;
  peaks: readonly number[] | null;
  eligible: boolean;
  starred: boolean;
};
export type Row = {
  optional: boolean;
  cue: AudioCue;
  parts: { direction: Direction; takes: Take[] }[];
  all: Take[];
  selected: string | undefined;
};
export const numberLabel = (n: number) => String(n).padStart(2, "0");
export const takeLabel = (a: Take) => `${a.direction.name} · ${numberLabel(a.no)}`;
export const durationLabel = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${ms} ms`);

function MiniWave({ peaks }: { peaks: readonly number[] }) {
  const count = 24;
  const d = Array.from({ length: count }, (_, i) => {
    const y = Math.max(
      1,
      ...peaks
        .slice(Math.floor((i * peaks.length) / count), Math.ceil(((i + 1) * peaks.length) / count))
        .map((v) => v * 10),
    );
    return `M${i * 2 + 1} ${11 - y}v${2 * y}`;
  }).join(" ");
  return (
    <svg width="48" height="22" viewBox="0 0 48 22" aria-hidden="true">
      <path d={d} stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
    </svg>
  );
}

export function ReviewGrid({
  rows,
  dirs,
  row,
  active,
  playing,
  play,
  focus,
  edit,
  manage,
  importSlot,
  keys,
}: {
  readonly rows: readonly Row[];
  readonly dirs: readonly Direction[];
  readonly row: Row;
  readonly active: Take | undefined;
  readonly playing: string | undefined;
  readonly play: (take: Take) => void;
  readonly focus: (key: string) => void;
  readonly edit: (d: Direction) => void;
  readonly manage: (cue: AudioCue, d: Direction) => void;
  readonly importSlot: (cue: AudioCue, d: Direction, file?: File) => void;
  readonly keys: (e: KeyboardEvent) => void;
}) {
  const { message } = App.useApp();
  const grid = useRef<HTMLDivElement>(null);
  const current = active?.id ?? row.cue.key;
  useEffect(() => {
    if (current)
      grid.current
        ?.querySelector('[data-focus="true"], tr.active:not(:has([data-focus="true"]))')
        ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [current]);
  return (
    <section className="matrix" ref={grid} tabIndex={-1} aria-label="动作与设计方向" onKeyDown={keys}>
      <table style={{ "--cols": dirs.length, "--rows": rows.length } as CSSProperties}>
        <thead>
          <tr>
            <th>
              游戏动作 <span>{rows.length}</span>
            </th>
            {dirs.map((d) => (
              <th key={d.id} className={active?.direction.id === d.id ? "column" : ""}>
                <Tooltip title={d.style}>
                  <button type="button" className="dirName" aria-label={`编辑方向 ${d.name}`} onClick={() => edit(d)}>
                    {d.name} <EditOutlined />
                  </button>
                </Tooltip>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              className={row === r ? "active" : ""}
              key={r.cue.key}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes("Files")) {
                  e.preventDefault();
                  e.currentTarget.classList.add("dropTarget");
                }
              }}
              onDragLeave={(e) => {
                if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget))
                  e.currentTarget.classList.remove("dropTarget");
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.currentTarget.classList.remove("dropTarget");
                const cell = (e.target as HTMLElement).closest("td")?.cellIndex;
                const direction = (cell ? dirs[cell - 1] : active?.direction) ?? dirs[0];
                if (direction && e.dataTransfer.files.length === 1)
                  importSlot(r.cue, direction, e.dataTransfer.files[0]);
                else if (e.dataTransfer.files.length > 1) void message.warning("每次请拖入一个音频文件");
              }}
            >
              <th scope="row">
                <button
                  type="button"
                  className="action"
                  onClick={() => {
                    focus(r.cue.key);
                    grid.current?.focus({ preventScroll: true });
                  }}
                  aria-pressed={row === r}
                  title={r.cue.trigger}
                >
                  <span className="group">
                    {r.cue.group} · {r.optional ? "可选" : "必填"}
                  </span>
                  <strong>{r.cue.name}</strong>
                  {r.selected && <CheckCircleFilled className="check" />}
                </button>
                <Tooltip title="导入本动作音频，也可拖入文件">
                  <button
                    type="button"
                    className="slotImport"
                    aria-label={`导入音频 ${r.cue.name}`}
                    onClick={() => {
                      const d = active?.direction ?? dirs[0];
                      if (d) importSlot(r.cue, d);
                    }}
                  >
                    <PlusOutlined />
                  </button>
                </Tooltip>
              </th>
              {r.parts
                .filter((part) => dirs.includes(part.direction))
                .map(({ direction, takes }) => (
                  <td key={direction.id} className={row === r && active?.direction === direction ? "cell" : ""}>
                    <div className="pads">
                      {takes.map((t) => {
                        const { item, id, no, eligible, peaks, starred } = t;
                        const focused = id === active?.id,
                          chosen = id === r.selected,
                          sounding = playing === id;
                        const ms = item?.attributes.duration_ms;
                        const info = [
                          item?.title,
                          typeof ms === "number" ? durationLabel(ms) : "",
                          !item ? "素材尚未读取" : !eligible ? "仅供试听" : "",
                          chosen ? "已选用" : "",
                          starred ? "已收藏" : "",
                        ]
                          .filter(Boolean)
                          .join(" · ");
                        return (
                          <Tooltip key={id} title={info} mouseEnterDelay={0.5}>
                            <button
                              type="button"
                              className={
                                "pad" +
                                (chosen ? " chosen" : "") +
                                (focused ? " focus" : "") +
                                (sounding ? " playing" : "")
                              }
                              data-focus={focused}
                              aria-label={item ? `试听 ${item.title}` : "候选尚未读取"}
                              aria-description={`${r.cue.name} · ${takeLabel(t)} · ${info}`}
                              aria-pressed={focused}
                              disabled={!item}
                              tabIndex={focused ? 0 : -1}
                              onClick={() => {
                                play(t);
                                grid.current?.focus({ preventScroll: true });
                              }}
                            >
                              {sounding ? (
                                <span className="eq">
                                  <i />
                                  <i />
                                  <i />
                                </span>
                              ) : chosen ? (
                                <CheckOutlined />
                              ) : !eligible ? (
                                <ExclamationCircleOutlined className="warn" />
                              ) : (
                                <CaretRightFilled />
                              )}
                              {numberLabel(no)}
                              {takes.length <= 2 && peaks && <MiniWave peaks={peaks} />}
                              {starred && <StarFilled className="star" />}
                            </button>
                          </Tooltip>
                        );
                      })}
                      {!takes.length && (
                        <button
                          type="button"
                          title={`关联素材件 · ${r.cue.name} / ${direction.name}`}
                          aria-label={`关联 ${r.cue.name} ${direction.name}`}
                          className="add"
                          onClick={() => manage(r.cue, direction)}
                        >
                          <PlusOutlined />
                        </button>
                      )}
                    </div>
                  </td>
                ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
