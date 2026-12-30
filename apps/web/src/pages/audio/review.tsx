import {
  AudioOutlined,
  CheckCircleFilled,
  ExclamationCircleOutlined,
  FilterOutlined,
  PlusOutlined,
  SearchOutlined,
  StarFilled,
  StarOutlined,
} from "@ant-design/icons";
import { Button, Empty, Input, Popover, Segmented, Select } from "antd";
import { type KeyboardEvent, useMemo, useState } from "react";
import type { AudioCue, AudioWorkspaceView, Combination, Direction } from "../../api/queries/audio-workspace.ts";
import type { ItemRow } from "../../api/queries/items.ts";
import { waveformOf } from "../../lib/audio.ts";
import type { MatrixListen } from "./listen.ts";
import { ReviewGrid, type Row, type Take } from "./review-grid.tsx";
import { ReviewInspector } from "./review-inspector.tsx";
import { Transport } from "./transport.tsx";

export function Review({
  optionalKeys,
  gameId,
  view,
  items,
  product,
  mix,
  listen,
  busy,
  choose,
  star,
  edit,
  importSlot,
  manage,
  details,
  batch,
}: {
  readonly optionalKeys: ReadonlySet<string>;
  readonly gameId: string;
  readonly view: AudioWorkspaceView;
  readonly items: ReadonlyMap<string, ItemRow>;
  readonly product: Parameters<typeof waveformOf>[0];
  readonly mix: Combination | undefined;
  readonly listen: MatrixListen;
  readonly busy: boolean;
  readonly choose: (key: string, take?: Take) => void;
  readonly star: (id: string) => void;
  readonly edit: (d: Direction | "new") => void;
  readonly importSlot: (cue: AudioCue, d: Direction, file?: File) => void;
  readonly manage: (cue: AudioCue, d: Direction, source?: ItemRow) => void;
  readonly details: (c: AudioCue) => void;
  readonly batch: () => void;
}) {
  const { design, workspace: w, eligible_ids } = view;
  const [filter, setFilter] = useState("全部");
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<string>();
  const [visible, setVisible] = useState<string[]>([]);
  const [position, move] = useState<{ key: string; id?: string }>();
  const [expanded, expand] = useState(false);
  const { stop } = listen;
  const rows = useMemo<Row[]>(() => {
    const stars = new Set(w.stars),
      eligible = new Set(eligible_ids);
    return design.cues.map((cue) => {
      const parts = w.directions.map((direction) => ({
        direction,
        takes: (direction.cells.find((c) => c.key === cue.key)?.items ?? []).map((id, i) => {
          const item = items.get(id);
          return {
            id,
            no: i + 1,
            direction,
            item,
            peaks: item ? waveformOf(product, item.attributes) : null,
            eligible: eligible.has(id),
            starred: stars.has(id),
          };
        }),
      }));
      return {
        cue,
        optional: optionalKeys.has(cue.key),
        parts,
        all: parts.flatMap((p) => p.takes),
        selected: mix?.choices.find((c) => c.key === cue.key)?.item_id,
      };
    });
  }, [design, w, mix, eligible_ids, items, product, optionalKeys]);
  const dirs = w.directions.filter((d) => !visible.length || visible.includes(d.id));
  const shown = rows.filter(
    ({ cue, selected, all }) =>
      (!group || cue.group === group) &&
      (cue.name + cue.trigger).includes(query.trim()) &&
      (filter === "全部" ||
        (filter === "已选" && selected) ||
        (filter === "待选" && !selected) ||
        (filter === "收藏" && all.some((t) => t.starred && dirs.includes(t.direction)))),
  );
  const row = shown.find((r) => r.cue.key === position?.key) ?? shown[0];
  const visibleTakes = (r: Row) => r.all.filter((t) => dirs.includes(t.direction));
  const first = (r: Row) => {
    const takes = visibleTakes(r);
    return takes.find((t) => t.id === r.selected) ?? takes.find((t) => t.eligible) ?? takes[0];
  };
  const active = row ? (visibleTakes(row).find((t) => t.id === position?.id) ?? first(row)) : undefined;
  const takes = row ? visibleTakes(row).filter((t) => t.item) : [];
  const playlist = rows.flatMap((r) => r.all.filter((t) => t.id === r.selected));
  const playingId = listen.current?.id;
  const playingRow = playingId ? rows.find((r) => r.all.some((t) => t.id === playingId)) : undefined;
  function reset() {
    stop();
    setGroup(undefined);
    setFilter("全部");
    setVisible([]);
    setQuery("");
  }
  function focus(key: string) {
    stop();
    move({ key });
  }
  function play(list: Take[], from = 0, label?: string) {
    if (list.some((t) => !dirs.includes(t.direction))) setVisible([]);
    listen.play(
      list,
      (id) => {
        const match = rows.find((r) => r.all.some((t) => t.id === id));
        if (match) move({ key: match.cue.key, id });
      },
      from,
      label,
    );
  }
  function shift(by: number) {
    if (!takes.length) return;
    const next = takes[((active ? takes.indexOf(active) : -1) + by + takes.length) % takes.length];
    if (next) play([next]);
  }
  function change(by: number) {
    if (!row) return;
    const target = shown[(shown.indexOf(row) + by + shown.length) % shown.length];
    if (!target) return;
    const same = visibleTakes(target).filter((t) => t.direction === active?.direction);
    const next = same.find((t) => t.no === active?.no) ?? same[0] ?? first(target);
    if (next?.item) play([next]);
    else focus(target.cue.key);
  }
  function select(take?: Take) {
    if (!row || busy || (take && !take.eligible)) return;
    stop();
    if (filter === "待选" || filter === "已选") setFilter("全部");
    choose(row.cue.key, take);
  }
  function favorite(id: string) {
    if (!busy) {
      if (filter === "收藏" && w.stars.includes(id)) stop();
      star(id);
    }
  }
  function keys(e: KeyboardEvent) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing || !row) return;
    if (e.target !== e.currentTarget && (e.key === "Enter" || e.key === " ")) return;
    if (!["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp", " ", "Escape", "s", "Enter"].includes(e.key)) return;
    e.preventDefault();
    if (e.repeat) return;
    switch (e.key) {
      case "ArrowLeft":
        return shift(-1);
      case "ArrowRight":
        return shift(1);
      case "ArrowDown":
        return change(1);
      case "ArrowUp":
        return change(-1);
      case " ":
        if (active?.item) play([active]);
        return;
      case "Escape":
        return stop();
      case "s":
        if (active?.item) favorite(active.id);
        return;
      case "Enter":
        if (active?.item && active.id !== row.selected) select(active);
        return;
    }
  }
  const open = (fn: () => void) => {
    stop();
    fn();
  };
  return (
    <>
      <div className="body">
        <section className="board">
          <div className="tools">
            <Segmented
              value={filter}
              onChange={(s) => {
                stop();
                setFilter(s);
              }}
              options={["全部", "待选", "已选", "收藏"].map((s) => ({
                value: s,
                label:
                  s === "收藏" ? (
                    <>
                      <StarOutlined /> 收藏
                    </>
                  ) : (
                    s
                  ),
              }))}
            />
            <Select
              value={group}
              placeholder="全部分组"
              aria-label="动作分组"
              allowClear
              onChange={(s) => {
                stop();
                setGroup(s);
              }}
              options={[...new Set(rows.map((r) => r.cue.group))].map((v) => ({ value: v, label: v }))}
              style={{ width: 112 }}
            />
            <Input
              prefix={<SearchOutlined />}
              allowClear
              placeholder="搜索动作"
              value={query}
              onChange={(e) => {
                stop();
                setQuery(e.target.value);
              }}
            />
            <Popover
              trigger="click"
              title="比较设计方向"
              content={
                <Select
                  mode="multiple"
                  aria-label="比较设计方向"
                  value={visible}
                  allowClear
                  style={{ width: 268 }}
                  placeholder="全部设计方向"
                  options={w.directions.map((d) => ({ label: d.name, value: d.id }))}
                  onChange={(v) => {
                    stop();
                    setVisible(v);
                  }}
                />
              }
            >
              <Button type={visible.length ? "primary" : "text"} aria-label="筛选设计方向" icon={<FilterOutlined />} />
            </Popover>
            <Button
              type="text"
              aria-label="新建设计方向"
              icon={<PlusOutlined />}
              onClick={() => open(() => edit("new"))}
            >
              设计方向
            </Button>
            <Button type="text" disabled={!w.directions.length} icon={<AudioOutlined />} onClick={() => open(batch)}>
              成组生产
            </Button>
          </div>
          {!w.directions.length ? (
            <Empty description="创建一个设计方向，按动作关联素材库里的声音">
              <Button type="primary" onClick={() => edit("new")}>
                创建首个方向
              </Button>
            </Empty>
          ) : row && dirs.length ? (
            <ReviewGrid
              rows={shown}
              dirs={dirs}
              row={row}
              active={active}
              playing={listen.state.playing ? listen.current?.id : undefined}
              play={(t) => play([t])}
              focus={focus}
              edit={(d) => open(() => edit(d))}
              manage={(cue, d) => {
                focus(cue.key);
                manage(cue, d);
              }}
              importSlot={(cue, d, file) =>
                open(() => {
                  focus(cue.key);
                  importSlot(cue, d, file);
                })
              }
              keys={keys}
            />
          ) : (
            <Empty description="没有匹配的动作或方向">
              <Button onClick={reset}>清除筛选</Button>
            </Empty>
          )}
          <div className="legend">
            <span>
              <CheckCircleFilled className="check" /> 组合已选
            </span>
            <span>
              <StarFilled className="gold" /> 已收藏
            </span>
            <span>
              <ExclamationCircleOutlined className="warn" /> 仅供试听
            </span>
          </div>
        </section>
        {row && dirs.length > 0 && (
          <ReviewInspector
            key={row.cue.key}
            gameId={gameId}
            row={row}
            active={active}
            listen={listen}
            play={play}
            star={favorite}
            choose={select}
            clear={() => select()}
            cut={() => {
              if (active?.item) open(() => manage(row.cue, active.direction, active.item));
            }}
            manage={() => {
              const d = active?.direction ?? dirs[0];
              if (d) open(() => manage(row.cue, d));
            }}
            details={() => open(() => details(row.cue))}
            busy={busy}
            expanded={expanded}
          />
        )}
      </div>
      <Transport
        listen={listen}
        step={shift}
        row={playingRow ?? row}
        active={active}
        takes={takes}
        mix={playlist}
        play={play}
        playMix={() => {
          reset();
          play(playlist, 0, "连听组合");
        }}
        expanded={expanded}
        toggle={() => expand(!expanded)}
      />
    </>
  );
}
