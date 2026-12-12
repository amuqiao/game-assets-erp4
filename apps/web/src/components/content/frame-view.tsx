// FrameView（ADR-0032 §2 白名单，ADR-0042 §12）：横条原件（等宽帧自左向右）的原图与按帧切开的视图。原图点开全屏、按像素
// 放大不平滑；帧标 1…N，给了状态名就标状态名；可叠帧网格与一条可上下移动的基线（看各帧脚底是否对齐）；背景在棋盘格、
// 深、浅之间切换。帧的尺寸从图本身量（自然宽 ÷ 帧数），不读产品属性。`FramePlayer`、`FrameCompare` 共用这里的帧格与背景。
import { Flex, Image, Segmented, Slider, Switch, Typography, theme } from "antd";
import { type CSSProperties, useEffect, useState } from "react";

export type Backdrop = "checker" | "dark" | "light";

export const BACKDROP_OPTIONS: { label: string; value: Backdrop }[] = [
  { label: "棋盘格", value: "checker" },
  { label: "深", value: "dark" },
  { label: "浅", value: "light" },
];

/** 背景的样式：棋盘格看透明，深浅底看描边与发白发黑的边。 */
export function backdropStyle(backdrop: Backdrop): CSSProperties {
  if (backdrop === "dark") return { background: "#1f1f1f" };
  if (backdrop === "light") return { background: "#fafafa" };
  return { background: "repeating-conic-gradient(#d9d9d9 0% 25%, #ffffff 0% 50%) 50% / 16px 16px" };
}

export function BackdropSwitch({ value, onChange }: { value: Backdrop; onChange: (value: Backdrop) => void }) {
  return (
    <Segmented<Backdrop> size="small" aria-label="背景" options={BACKDROP_OPTIONS} value={value} onChange={onChange} />
  );
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** 图的自然尺寸（加载完成前为 null）；换图时重新量。 */
export function useNaturalSize(src: string): Size | null {
  const [size, setSize] = useState<{ src: string; size: Size } | null>(null);
  useEffect(() => {
    const image = new window.Image();
    image.onload = () => setSize({ src, size: { width: image.naturalWidth, height: image.naturalHeight } });
    image.src = src;
    return () => {
      image.onload = null;
    };
  }, [src]);
  return size?.src === src ? size.size : null;
}

/** 一帧的像素尺寸：横条等分。 */
export const frameSize = (strip: Size, frames: number): Size => ({
  width: Math.floor(strip.width / frames),
  height: strip.height,
});

/** 放进 `box` 见方的显示比例：能整数放大就整数放大（像素清晰），放不下就缩小。 */
export function fitScale(frame: Size, box: number): number {
  const fit = box / Math.max(frame.width, frame.height);
  return fit >= 1 ? Math.floor(fit) : fit;
}

export interface FrameCellProps {
  readonly src: string;
  readonly strip: Size;
  readonly frames: number;
  /** 第几帧（从 0 起）。 */
  readonly frame: number;
  readonly scale: number;
  readonly label: string;
  readonly style?: CSSProperties;
}

/** 横条里的一帧：背景图按帧偏移，按像素放大不平滑。 */
export function FrameCell({ src, strip, frames, frame, scale, label, style }: FrameCellProps) {
  const size = frameSize(strip, frames);
  return (
    <div
      role="img"
      aria-label={label}
      style={{
        width: size.width * scale,
        height: size.height * scale,
        backgroundImage: `url("${src}")`,
        backgroundRepeat: "no-repeat",
        backgroundSize: `${strip.width * scale}px ${strip.height * scale}px`,
        backgroundPosition: `${-frame * size.width * scale}px 0`,
        imageRendering: "pixelated",
        ...style,
      }}
    />
  );
}

/** 第 i 帧的名字：状态名，或序号。 */
export const frameLabel = (labels: readonly string[] | null | undefined, i: number): string =>
  labels?.[i] ?? String(i + 1);

export interface FrameViewProps {
  readonly src: string;
  readonly frames: number;
  readonly labels?: readonly string[] | null;
  readonly alt: string;
}

/** 帧视图里每帧的显示框（像素）。 */
const CELL_BOX = 160;

export function FrameView({ src, frames, labels, alt }: FrameViewProps) {
  const { token } = theme.useToken();
  const strip = useNaturalSize(src);
  const [backdrop, setBackdrop] = useState<Backdrop>("checker");
  const [grid, setGrid] = useState(true);
  const [baseline, setBaseline] = useState<number | null>(null);
  const scale = strip === null ? 1 : fitScale(frameSize(strip, frames), CELL_BOX);
  return (
    <Flex vertical gap="small">
      <Flex gap="middle" align="center" wrap>
        <BackdropSwitch value={backdrop} onChange={setBackdrop} />
        <Flex gap={4} align="center">
          <Switch size="small" checked={grid} onChange={setGrid} aria-label="网格" />
          <Typography.Text>网格</Typography.Text>
        </Flex>
        <Flex gap={4} align="center">
          <Switch
            size="small"
            checked={baseline !== null}
            onChange={(on) => setBaseline(on ? 90 : null)}
            aria-label="基线"
          />
          <Typography.Text>基线</Typography.Text>
          {baseline === null ? null : (
            <Slider
              style={{ width: 120 }}
              min={0}
              max={100}
              value={baseline}
              onChange={setBaseline}
              tooltip={{ formatter: (v) => `${v}%` }}
              ariaLabelForHandle="基线位置"
            />
          )}
        </Flex>
        {strip === null ? null : (
          <Typography.Text type="secondary">
            {frames} 帧 · 每帧 {frameSize(strip, frames).width} × {strip.height}
          </Typography.Text>
        )}
      </Flex>
      <div style={{ ...backdropStyle(backdrop), padding: token.paddingXS, borderRadius: token.borderRadius }}>
        <Image
          src={src}
          alt={alt}
          width="100%"
          style={{ maxHeight: "30vh", objectFit: "contain", imageRendering: "pixelated" }}
        />
      </div>
      {strip === null ? (
        <Typography.Text type="secondary">加载中…</Typography.Text>
      ) : (
        <Flex gap="small" wrap role="list" aria-label="帧">
          {Array.from({ length: frames }, (_, i) => (
            <Flex key={frameLabel(labels, i)} vertical align="center" gap={4} role="listitem">
              <div
                style={{
                  ...backdropStyle(backdrop),
                  position: "relative",
                  outline: grid ? `1px dashed ${token.colorBorder}` : undefined,
                }}
              >
                <FrameCell
                  src={src}
                  strip={strip}
                  frames={frames}
                  frame={i}
                  scale={scale}
                  label={`${alt} ${frameLabel(labels, i)}`}
                />
                {baseline === null ? null : (
                  <div
                    aria-hidden
                    style={{
                      position: "absolute",
                      left: 0,
                      right: 0,
                      top: `${baseline}%`,
                      borderTop: `1px solid ${token.colorError}`,
                    }}
                  />
                )}
              </div>
              <Typography.Text>{frameLabel(labels, i)}</Typography.Text>
            </Flex>
          ))}
        </Flex>
      )}
    </Flex>
  );
}
