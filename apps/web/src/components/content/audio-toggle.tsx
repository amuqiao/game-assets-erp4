// 播放 / 暂停小按钮（ADR-0042 §12，ADR-0032 §2 `AudioToggle`）：行内、缩略格、对比、选件弹窗与报告共用，经全页同一个
// 试听上下文（`audio-listen.tsx`）；点它不触发所在行或卡片的点击。卸载时若它的声音正在响就停。
import { CaretRightFilled, PauseOutlined } from "@ant-design/icons";
import { Button, Tooltip } from "antd";
import { useEffect } from "react";
import { useListen } from "./audio-listen.tsx";

export interface AudioToggleProps {
  readonly src: string;
  /** 说明是哪个声音，给读屏与悬停（「播放 候选 1」）。 */
  readonly label: string;
  readonly loop?: boolean;
  readonly size?: "small" | "middle";
}

export function AudioToggle({ src, label, loop = false, size = "small" }: AudioToggleProps) {
  const { state, toggle, release } = useListen();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `release` is stable; only a changed `src` re-registers
  useEffect(() => () => release(src), [src]);
  const mine = state.src === src;
  const playing = mine && state.playing;
  const failed = mine && state.failed;
  const button = (
    <Button
      shape="circle"
      size={size}
      danger={failed}
      type={playing ? "primary" : "default"}
      aria-label={`${playing ? "暂停" : "播放"} ${label}`}
      icon={playing ? <PauseOutlined /> : <CaretRightFilled />}
      onClick={(event) => {
        event.stopPropagation();
        toggle(src, { loop });
      }}
      onKeyDown={(event) => {
        // 播放键归按钮，Escape 交给所在抽屉或弹窗。
        if (event.key === " " || event.key === "Enter") event.stopPropagation();
      }}
    />
  );
  return failed ? <Tooltip title="播放失败（可能已过期）">{button}</Tooltip> : button;
}
