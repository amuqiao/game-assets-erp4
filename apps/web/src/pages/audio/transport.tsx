import {
  ControlOutlined,
  PlayCircleFilled,
  PlayCircleOutlined,
  QuestionCircleOutlined,
  RetweetOutlined,
  SoundOutlined,
  StepBackwardFilled,
  StepForwardFilled,
} from "@ant-design/icons";
import { Button, Popover, Slider } from "antd";
import type { MatrixListen } from "./listen.ts";
import { type Take, takeLabel } from "./review-grid.tsx";

export function Transport({
  listen,
  step,
  name,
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
  readonly name: string | undefined;
  readonly active: Take | undefined;
  readonly takes: Take[];
  readonly mix: Take[];
  readonly play: (list: Take[]) => void;
  readonly playMix: () => void;
  readonly expanded: boolean;
  readonly toggle: () => void;
}) {
  const queue = listen.current;
  return (
    <footer>
      <div className="transport">
        <Button
          type="text"
          icon={<StepBackwardFilled />}
          aria-label="上一声"
          onClick={() => step(-1)}
          disabled={takes.length < 2}
        />
        <button
          type="button"
          className="master"
          aria-label={queue ? "停止" : "播放"}
          onClick={() => {
            if (queue) listen.stop();
            else if (active) play([active]);
          }}
          disabled={!queue && !active?.item}
        >
          {queue ? <span className="stopIcon" /> : <PlayCircleFilled />}
        </button>
        <Button
          type="text"
          aria-label="下一声"
          icon={<StepForwardFilled />}
          onClick={() => step(1)}
          disabled={takes.length < 2}
        />
      </div>
      <div className="now" aria-live="polite">
        <b>
          {name ?? "未选择动作"} {queue && queue.total > 1 ? ` · ${queue.index}/${queue.total}` : ""}
        </b>
        <span>{queue?.label ?? (active ? takeLabel(active) : "没有候选")}</span>
      </div>
      <Button className="detailBtn" disabled={!name} onClick={toggle}>
        {expanded ? "返回" : "详情"}
      </Button>
      <Button disabled={!takes.length} icon={<PlayCircleOutlined />} onClick={() => play(takes)}>
        连听本行 {takes.length}
      </Button>
      <Button disabled={!mix.length || mix.some((t) => !t.item)} className="whole" onClick={playMix}>
        连听组合
      </Button>
      <div className="flex" />
      <Button
        type={listen.loop ? "primary" : "text"}
        aria-label="循环试听"
        icon={<RetweetOutlined />}
        aria-pressed={listen.loop}
        onClick={() => listen.setLoop(!listen.loop)}
      >
        循环
      </Button>
      <Popover
        trigger="click"
        content={
          <div style={{ width: 190 }}>
            连听间隔 · {listen.gap} ms
            <Slider
              aria-label="连听间隔毫秒"
              min={0}
              max={5000}
              step={50}
              value={listen.gap}
              onChange={listen.setGap}
            />
          </div>
        }
      >
        <Button type="text" aria-label="连听间隔" icon={<ControlOutlined />} />
      </Popover>
      <div className="vol">
        <SoundOutlined />
        <Slider
          aria-label="试听音量"
          min={0}
          max={1}
          step={0.05}
          value={listen.volume}
          onChange={listen.setVolume}
          tooltip={{ formatter: (v) => (v === undefined ? "" : `${Math.round(v * 100)}%`) }}
        />
      </div>
      <Popover
        trigger="click"
        content={
          <div>
            <strong>矩阵快捷键</strong>
            {[
              ["← →", "切换候选并试听"],
              ["↑ ↓", "切换动作并试听"],
              ["空格", "从头重听"],
              ["S", "切换收藏"],
              ["Enter", "选用当前候选"],
              ["Esc", "停止连听"],
            ].map(([key, text]) => (
              <p key={key}>
                <kbd style={{ display: "inline-block", width: 60 }}>{key}</kbd>
                {text}
              </p>
            ))}
          </div>
        }
      >
        <Button type="text" className="help" icon={<QuestionCircleOutlined />}>
          快捷键
        </Button>
      </Popover>
    </footer>
  );
}
