// 波形（ADR-0042 §12，ADR-0032 §2 `Waveform`）：按峰值（0–1，产品声明的 `media.waveform`，96 段）画 SVG 竖条；`progress`
// 之前的部分加深，点哪播哪（`onSeek` 收 0–1 的比例），`seam` 时在首尾画接缝标线。只画，不播，不算波形。
import { theme } from "antd";

export interface WaveformProps {
  readonly peaks: readonly number[];
  /** 已播比例（0–1）；不给就不分深浅。 */
  readonly progress?: number;
  readonly onSeek?: (fraction: number) => void;
  /** 循环时在首尾接缝处标线。 */
  readonly seam?: boolean;
  readonly height: number | string;
  readonly label?: string;
}

const BAR = 0.7;
const SEAM = 1.4;

export function Waveform({ peaks, progress, onSeek, seam = false, height, label = "波形" }: WaveformProps) {
  const { token } = theme.useToken();
  const count = peaks.length;
  const played = progress === undefined ? 0 : Math.round(progress * count);
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: click-to-seek is a pointer shortcut; the play button beside it is the keyboard path
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${count} 100`}
      preserveAspectRatio="none"
      width="100%"
      height={height}
      style={{ display: "block", cursor: onSeek === undefined ? "inherit" : "pointer" }}
      onClick={(event) => {
        if (onSeek === undefined) return;
        const box = event.currentTarget.getBoundingClientRect();
        onSeek(Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)));
      }}
    >
      {peaks.map((peak, index) => {
        const bar = Math.max(4, Math.min(1, Math.max(0, peak)) * 100);
        return (
          <rect
            // biome-ignore lint/suspicious/noArrayIndexKey: bars are positions
            key={index}
            x={index + (1 - BAR) / 2}
            y={(100 - bar) / 2}
            width={BAR}
            height={bar}
            fill={index < played ? token.colorPrimary : `var(--audio-wave-rest, ${token.colorFill})`}
          />
        );
      })}
      {seam ? (
        <g data-seam stroke={token.colorWarning} strokeWidth={SEAM} vectorEffect="non-scaling-stroke">
          <line x1={0} x2={0} y1={0} y2={100} />
          <line x1={count} x2={count} y1={0} y2={100} />
        </g>
      ) : null}
    </svg>
  );
}
