import {
  BorderOutlined,
  MoreOutlined,
  PauseCircleFilled,
  PlayCircleFilled,
  RetweetOutlined,
  SoundOutlined,
  StepBackwardFilled,
  StepForwardFilled,
} from "@ant-design/icons";
import { Button, Flex, Popover, Slider } from "antd";
import { useState } from "react";
import type { MatrixListen } from "./listen.ts";
import type { Row, Take } from "./review-grid.tsx";

function clock(seconds: number) {
  const hundredths = Math.round(seconds * 100);
  const minutes = String(Math.floor(hundredths / 6000)).padStart(2, "0");
  const wholeSeconds = String(Math.floor(hundredths / 100) % 60).padStart(2, "0");
  const fraction = String(hundredths % 100).padStart(2, "0");
  return `${minutes}:${wholeSeconds}.${fraction}`;
}

function Timeline({ listen, duration }: { readonly listen: MatrixListen; readonly duration: number }) {
  const [preview, setPreview] = useState<number>();
  const time = preview === undefined ? Math.min(listen.time, duration) : preview * duration;
  return (
    <div className="timeline">
      <Slider
        ariaLabelForHandle="试听进度"
        ariaValueTextFormatterForHandle={(value) => clock(value * duration)}
        disabled={!listen.canLocate}
        min={0}
        max={1}
        step={0.001}
        value={duration ? time / duration : 0}
        tooltip={{ open: false }}
        onChange={setPreview}
        onChangeComplete={(from) => {
          setPreview(undefined);
          listen.scrub(from);
        }}
      />
      <div className="timecode">
        <span>
          {clock(time)} / {duration ? clock(duration) : "—"}
        </span>
        {duration > 0 && duration < 1 && (
          <small>
            {Math.round(time * 1000)} / {Math.round(duration * 1000)} ms
          </small>
        )}
      </div>
    </div>
  );
}

export function Transport({
  listen,
  step,
  row,
  active,
  takes,
  mix,
  play,
  playMix,
  expanded,
  toggle,
}: {
  readonly listen: MatrixListen;
  readonly step: (by: number) => void;
  readonly row: Row | undefined;
  readonly active: Take | undefined;
  readonly takes: Take[];
  readonly mix: Take[];
  readonly play: (list: Take[], from?: number, label?: string) => void;
  readonly playMix: () => void;
  readonly expanded: boolean;
  readonly toggle: () => void;
}) {
  const { current, phase, state } = listen;
  const heard = current ? row?.all.find((take) => take.id === current.id) : active;
  const title = heard?.item?.title;
  const origin = heard?.item?.attributes.origin;
  const status = title && (heard?.id === row?.selected ? "已选用" : heard?.eligible ? undefined : "仅供试听");
  const measured = heard?.item?.attributes.duration_ms;
  const duration =
    current && Number.isFinite(state.duration) && state.duration > 0
      ? state.duration
      : typeof measured === "number" && measured > 0
        ? measured / 1000
        : 0;
  const running = phase === "playing" || phase === "waiting";
  const action = running ? "暂停" : phase === "paused" ? "继续播放" : phase === "ended" ? "重听" : "播放";
  function pressPlay() {
    if (running) listen.pause();
    else if (phase === "paused") listen.resume();
    else if (phase === "ended") listen.replay();
    else if (active?.item) play([active]);
  }
  const queueControls = (
    <>
      <Button disabled={!takes.length} onClick={() => play(takes, 0, "连听本行")}>
        连听本行 {takes.length}
      </Button>
      <Button disabled={!mix.length || mix.some((take) => !take.item)} onClick={playMix}>
        连听组合
      </Button>
    </>
  );
  const volume = (
    <Flex className="vol" align="center" gap="small">
      <SoundOutlined />
      <Slider
        ariaLabelForHandle="试听音量"
        min={0}
        max={1}
        step={0.05}
        value={listen.volume}
        onChange={listen.setVolume}
        tooltip={{ formatter: (v) => (v === undefined ? "" : `${Math.round(v * 100)}%`) }}
      />
    </Flex>
  );
  return (
    <section className="transportBar" aria-label="试听播放条">
      <div className="now" aria-live="polite">
        <div className="nowCue">
          <b>
            {row?.cue.name ?? "未选择动作"}
            {heard && ` · ${heard.direction.name}`}
          </b>
          {current?.total && current.total > 1 ? (
            <span className="queuePosition">
              {current.label} {current.index} / {current.total}
            </span>
          ) : null}
        </div>
        <div className="nowClip">
          <span className="clipTitle" title={title && typeof origin === "string" ? `${title} · ${origin}` : title}>
            {title ?? "没有候选"}
          </span>
          {status && <span className="clipStatus">{status}</span>}
        </div>
      </div>
      <Button className="detailBtn" disabled={!row} onClick={toggle}>
        {expanded ? "返回" : "详情"}
      </Button>
      <div className="transportControls">
        <div className="transport">
          <Button
            type="text"
            icon={<StepBackwardFilled />}
            aria-label="上一声"
            onClick={() => step(-1)}
            disabled={takes.length < 2}
          />
          <Button
            className="master"
            type="text"
            aria-label={action}
            title={action}
            icon={running ? <PauseCircleFilled /> : <PlayCircleFilled />}
            onClick={pressPlay}
            disabled={!current && !active?.item}
          />
          <Button
            type="text"
            aria-label="停止"
            title="停止"
            icon={<BorderOutlined />}
            onClick={listen.stop}
            disabled={!current}
          />
          <Button
            type="text"
            aria-label="下一声"
            onClick={() => step(1)}
            disabled={takes.length < 2}
            icon={<StepForwardFilled />}
          />
        </div>
        <Timeline key={heard?.id} listen={listen} duration={duration} />
        <div className="transportOptions">
          <div className="transportWide">{queueControls}</div>
          <Button
            type={listen.loop ? "primary" : "text"}
            aria-label="循环试听"
            aria-pressed={listen.loop}
            icon={<RetweetOutlined />}
            onClick={() => listen.setLoop(!listen.loop)}
          />
          <div className="transportWide">{volume}</div>
          <Popover
            trigger="click"
            content={
              <Flex vertical gap="small" style={{ width: 184 }}>
                <Flex className="audio-transport-compact" vertical gap="small">
                  {queueControls}
                  {volume}
                </Flex>
                <div>
                  连听间隔 · {listen.gap} ms
                  <Slider
                    ariaLabelForHandle="连听间隔毫秒"
                    min={0}
                    max={5000}
                    step={50}
                    value={listen.gap}
                    onChange={listen.setGap}
                  />
                </div>
                <span>← → 切换候选 · ↑ ↓ 切换动作</span>
                <span>空格重听 · Esc 停止</span>
                <span>S 收藏 · Enter 选用</span>
              </Flex>
            }
          >
            <Button type="text" aria-label="更多试听设置" icon={<MoreOutlined />} />
          </Popover>
        </div>
      </div>
    </section>
  );
}
