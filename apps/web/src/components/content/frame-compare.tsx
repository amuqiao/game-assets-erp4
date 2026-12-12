// FrameCompare（ADR-0032 §2 白名单，ADR-0042 §12）：2–4 件序列帧并排，同一个时钟同步播放（第 t 拍时每件显示自己的
// 第 t mod 帧数 帧）；播放、暂停、速度与背景对全部件生效。
import { Flex, Typography, theme } from "antd";
import { useState } from "react";
import { DEFAULT_FPS, FpsInput, PlayToggle, useTicker } from "./frame-player.tsx";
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

export interface CompareStrip {
  readonly key: string;
  readonly title: string;
  readonly src: string;
  readonly frames: number;
  readonly labels?: readonly string[] | null;
}

/** 每件的显示框（像素）。 */
const BOX = 160;

function Column({ strip, tick, backdrop }: { strip: CompareStrip; tick: number; backdrop: Backdrop }) {
  const { token } = theme.useToken();
  const size = useNaturalSize(strip.src);
  const frame = tick % strip.frames;
  return (
    <Flex vertical align="center" gap={4} role="group" aria-label={strip.title}>
      <div style={{ ...backdropStyle(backdrop), padding: token.paddingXS, borderRadius: token.borderRadius }}>
        {size === null ? (
          <div style={{ width: BOX, height: BOX }} />
        ) : (
          <FrameCell
            src={strip.src}
            strip={size}
            frames={strip.frames}
            frame={frame}
            scale={fitScale(frameSize(size, strip.frames), BOX)}
            label={`${strip.title} ${frameLabel(strip.labels, frame)}`}
          />
        )}
      </div>
      <Typography.Text ellipsis style={{ maxWidth: BOX }}>
        {strip.title}
      </Typography.Text>
      <Typography.Text type="secondary">
        {frameLabel(strip.labels, frame)} / {strip.frames}
      </Typography.Text>
    </Flex>
  );
}

export function FrameCompare({ strips }: { readonly strips: readonly CompareStrip[] }) {
  const [playing, setPlaying] = useState(true);
  const [fps, setFps] = useState(DEFAULT_FPS);
  const [backdrop, setBackdrop] = useState<Backdrop>("checker");
  const [tick] = useTicker(fps, playing);
  return (
    <Flex vertical gap="small">
      <Flex gap="small" align="center" wrap>
        <PlayToggle playing={playing} onChange={setPlaying} />
        <FpsInput value={fps} onChange={setFps} />
        <BackdropSwitch value={backdrop} onChange={setBackdrop} />
      </Flex>
      <Flex gap="middle" wrap>
        {strips.map((strip) => (
          <Column key={strip.key} strip={strip} tick={tick} backdrop={backdrop} />
        ))}
      </Flex>
    </Flex>
  );
}
