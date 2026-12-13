// 音频件的缩略（ItemThumb 的一支，ADR-0042 §12）：分类色底上画波形，中间一个 ▶ 试听；没有波形时放产品图标。
// 不画图片、不请求内容；点 ▶ 经全页共用的试听上下文播放。
import { theme } from "antd";
import type { CSSProperties, ReactNode } from "react";
import type { AudioCover } from "../../lib/audio.ts";
import { AudioToggle } from "../content/audio-toggle.tsx";
import { Waveform } from "../content/waveform.tsx";

export function AudioThumb({
  audio,
  alt,
  box,
  background,
  icon,
}: {
  readonly audio: AudioCover;
  readonly alt: string;
  /** The thumbnail's size (a square, or a card's cover). */
  readonly box: CSSProperties;
  readonly background: string;
  /** Shown instead of a waveform the product does not declare or the item lacks: the product's icon. */
  readonly icon: ReactNode;
}) {
  const { token } = theme.useToken();
  return (
    <div
      style={{
        ...box,
        position: "relative",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background,
        flex: "none",
        overflow: "hidden",
        borderRadius: token.borderRadiusSM,
      }}
    >
      <div style={{ position: "absolute", inset: "14% 6%", display: "flex", alignItems: "center" }}>
        {audio.peaks === null ? (
          <span style={{ margin: "0 auto", opacity: 0.4 }}>{icon}</span>
        ) : (
          <Waveform peaks={audio.peaks} height="100%" />
        )}
      </div>
      <div style={{ position: "relative" }}>
        <AudioToggle src={audio.src} label={alt} loop={audio.loop} />
      </div>
    </div>
  );
}
