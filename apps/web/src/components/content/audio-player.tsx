// 件详情原件区的音频播放（ADR-0042 §12，ADR-0032 §2 `AudioPlayer`）：有波形时是大波形（点哪播哪、已播部分加深，循环时
// 首尾标接缝线），没有时只显示时间条（不在浏览器里解码算波形）；下面是播放 / 暂停、时间、循环开关。声音经全页共用的
// 试听上下文播放。循环默认值由调用方按件的属性给（`defaultLoop`）。
import { Flex, Slider, Switch, Typography } from "antd";
import { useState } from "react";
import { useListen } from "./audio-listen.tsx";
import { AudioToggle } from "./audio-toggle.tsx";
import { Waveform } from "./waveform.tsx";

export interface AudioPlayerProps {
  readonly src: string;
  readonly label: string;
  /** 产品声明的波形峰值；没有就只显示时间条。 */
  readonly peaks: readonly number[] | null;
  readonly defaultLoop: boolean;
}

const clock = (seconds: number): string => {
  const whole = Number.isFinite(seconds) ? Math.floor(seconds) : 0;
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};

export function AudioPlayer({ src, label, peaks, defaultLoop }: AudioPlayerProps) {
  const { state, seek, setLoop } = useListen();
  const [loop, setLooping] = useState(defaultLoop);
  const mine = state.src === src;
  const time = mine ? state.time : 0;
  const duration = mine ? state.duration : 0;
  const knownDuration = Number.isFinite(duration) && duration > 0;
  const formatTime = (seconds: number) =>
    knownDuration && duration < 1 ? `${Math.round(seconds * 1000)} ms` : clock(seconds);
  const fraction = knownDuration ? Math.min(1, time / duration) : 0;
  return (
    <Flex vertical gap="small" role="group" aria-label={`播放 ${label}`}>
      {peaks === null ? (
        <Slider
          ariaLabelForHandle="时间条"
          min={0}
          max={1}
          step={0.001}
          value={fraction}
          tooltip={{ open: false }}
          onChange={(value) => seek(src, value, { loop })}
          style={{ margin: "4px 6px" }}
        />
      ) : (
        <Waveform peaks={peaks} progress={fraction} seam={loop} height={96} onSeek={(at) => seek(src, at, { loop })} />
      )}
      <Flex align="center" gap="small">
        <AudioToggle src={src} label={label} loop={loop} size="middle" />
        <Typography.Text type="secondary" aria-label="播放进度" style={{ fontVariantNumeric: "tabular-nums" }}>
          {formatTime(time)} / {knownDuration ? formatTime(duration) : "时长待加载"}
        </Typography.Text>
        <Flex align="center" gap={6} style={{ marginInlineStart: "auto" }}>
          <Typography.Text type="secondary">循环</Typography.Text>
          <Switch
            size="small"
            aria-label="循环"
            checked={loop}
            onChange={(next) => {
              setLooping(next);
              setLoop(src, next);
            }}
          />
        </Flex>
      </Flex>
    </Flex>
  );
}
