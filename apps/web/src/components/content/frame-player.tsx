// FramePlayer（ADR-0032 §2 白名单，ADR-0042 §12）：横条序列帧的播放预览。播放、暂停、循环、单步前后、速度（默认 8 fps，
// 只在预览里，不保存）；洋葱皮把上一帧半透明叠在当前帧下面；背景同帧视图。`useTicker` 是播放的时钟，`FrameCompare`
// 共用它让几件同步。
import { CaretRightOutlined, PauseOutlined, StepBackwardOutlined, StepForwardOutlined } from "@ant-design/icons";
import { Button, Flex, InputNumber, Switch, Typography, theme } from "antd";
import { type Dispatch, type SetStateAction, useEffect, useState } from "react";
import {
  type Backdrop,
  BackdropSwitch,
  backdropStyle,
  FrameCell,
  fitScale,
  frameLabel,
  frameSize,
  useNaturalSize,
} from "./frame-view.tsx";

/** 预览的默认速度（帧 / 秒）与可调范围。 */
export const DEFAULT_FPS = 8;
export const FPS_RANGE = { min: 1, max: 30 } as const;

/** 播放时钟：播放时每 1 / fps 秒加一；可以由调用方直接设（单步、回到开头）。 */
export function useTicker(fps: number, playing: boolean): [number, Dispatch<SetStateAction<number>>] {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => setTick((t) => t + 1), 1000 / fps);
    return () => window.clearInterval(timer);
  }, [fps, playing]);
  return [tick, setTick];
}

export function FpsInput({ value, onChange }: { value: number; onChange: (fps: number) => void }) {
  return (
    <InputNumber
      size="small"
      aria-label="速度"
      min={FPS_RANGE.min}
      max={FPS_RANGE.max}
      value={value}
      onChange={(v) => v !== null && onChange(v)}
      suffix="fps"
      style={{ width: 96 }}
    />
  );
}

export function PlayToggle({ playing, onChange }: { playing: boolean; onChange: (playing: boolean) => void }) {
  return (
    <Button size="small" icon={playing ? <PauseOutlined /> : <CaretRightOutlined />} onClick={() => onChange(!playing)}>
      {playing ? "暂停" : "播放"}
    </Button>
  );
}

export interface FramePlayerProps {
  readonly src: string;
  readonly frames: number;
  readonly labels?: readonly string[] | null;
  readonly alt: string;
}

/** 播放画面的显示框（像素）。 */
const STAGE_BOX = 320;

export function FramePlayer({ src, frames, labels, alt }: FramePlayerProps) {
  const { token } = theme.useToken();
  const strip = useNaturalSize(src);
  const [playing, setPlaying] = useState(frames > 1);
  const [loop, setLoop] = useState(true);
  const [onion, setOnion] = useState(false);
  const [fps, setFps] = useState(DEFAULT_FPS);
  const [backdrop, setBackdrop] = useState<Backdrop>("checker");
  const [tick, setTick] = useTicker(fps, playing);
  const frame = loop ? tick % frames : Math.min(tick, frames - 1);
  // 不循环时播到最后一帧就停。
  useEffect(() => {
    if (!loop && playing && tick >= frames - 1) setPlaying(false);
  }, [loop, playing, tick, frames]);
  const step = (by: number) => {
    setPlaying(false);
    setTick((frame + by + frames) % frames);
  };
  const scale = strip === null ? 1 : fitScale(frameSize(strip, frames), STAGE_BOX);
  const previous = (frame - 1 + frames) % frames;
  return (
    <Flex vertical gap="small">
      <Flex gap="small" align="center" wrap>
        <PlayToggle
          playing={playing}
          onChange={(next) => {
            if (next && !loop && frame === frames - 1) setTick(0);
            setPlaying(next);
          }}
        />
        <Button size="small" icon={<StepBackwardOutlined />} aria-label="上一帧" onClick={() => step(-1)} />
        <Button size="small" icon={<StepForwardOutlined />} aria-label="下一帧" onClick={() => step(1)} />
        <FpsInput value={fps} onChange={setFps} />
        <Flex gap={4} align="center">
          <Switch size="small" checked={loop} onChange={setLoop} aria-label="循环" />
          <Typography.Text>循环</Typography.Text>
        </Flex>
        <Flex gap={4} align="center">
          <Switch size="small" checked={onion} onChange={setOnion} aria-label="洋葱皮" />
          <Typography.Text>洋葱皮</Typography.Text>
        </Flex>
        <BackdropSwitch value={backdrop} onChange={setBackdrop} />
      </Flex>
      <Typography.Text aria-live="polite">
        第 {frame + 1} / {frames} 帧{labels?.[frame] === undefined ? "" : `（${labels[frame]}）`}
      </Typography.Text>
      {strip === null ? (
        <Typography.Text type="secondary">加载中…</Typography.Text>
      ) : (
        <Flex>
          <div
            style={{
              ...backdropStyle(backdrop),
              position: "relative",
              padding: token.paddingXS,
              borderRadius: token.borderRadius,
            }}
          >
            {onion && frames > 1 ? (
              <FrameCell
                src={src}
                strip={strip}
                frames={frames}
                frame={previous}
                scale={scale}
                label={`洋葱皮 ${frameLabel(labels, previous)}`}
                style={{ position: "absolute", top: token.paddingXS, left: token.paddingXS, opacity: 0.35 }}
              />
            ) : null}
            <FrameCell
              src={src}
              strip={strip}
              frames={frames}
              frame={frame}
              scale={scale}
              label={`${alt} ${frameLabel(labels, frame)}`}
              style={{ position: "relative" }}
            />
          </div>
        </Flex>
      )}
    </Flex>
  );
}
