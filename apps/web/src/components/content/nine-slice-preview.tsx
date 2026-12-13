// NineSlicePreview（ADR-0032 §2 白名单，ADR-0042 §12 界面图边距预览）：用浏览器原生的 CSS `border-image` 把界面图按四个
// 边距切成九宫格，在几个尺寸下拉伸显示（最小、原尺寸、两倍、一个宽扁条），看四角不变形、边与中间拉伸得是否自然。
// 边距是图的像素数，边框宽度取同一数值，所以四角按 1:1 显示；图的自然尺寸从图本身量。
import { Flex, Typography, theme } from "antd";
import type { NineSliceMargins } from "../../lib/nine-slice.ts";
import { backdropStyle, type Size, useNaturalSize } from "./frame-view.tsx";

/** The sizes to show: just above the margins, the image's own, twice that, and a wide strip. */
export function previewSizes(natural: Size, margins: NineSliceMargins): Size[] {
  const [across, down] = [margins.left + margins.right, margins.top + margins.bottom];
  return [
    { width: across + 16, height: down + 16 },
    natural,
    { width: natural.width * 2, height: natural.height * 2 },
    { width: natural.width * 3, height: Math.max(down + 16, Math.round(natural.height / 2)) },
  ];
}

export interface NineSlicePreviewProps {
  readonly src: string;
  readonly margins: NineSliceMargins;
  readonly alt: string;
}

export function NineSlicePreview({ src, margins, alt }: NineSlicePreviewProps) {
  const { token } = theme.useToken();
  const natural = useNaturalSize(src);
  if (natural === null) return <Typography.Text type="secondary">正在量图的尺寸…</Typography.Text>;
  const { top, right, bottom, left } = margins;
  if (left + right >= natural.width || top + bottom >= natural.height)
    return (
      <Typography.Text type="danger">
        边距（{top} / {right} / {bottom} / {left}）已把图（{natural.width}×{natural.height}）切没了
      </Typography.Text>
    );
  return (
    <Flex
      wrap
      gap="middle"
      align="flex-start"
      role="group"
      aria-label="九宫格预览"
      style={{ ...backdropStyle("checker"), padding: token.paddingSM, borderRadius: token.borderRadius }}
    >
      {previewSizes(natural, margins).map((size) => (
        <Flex key={`${size.width}x${size.height}`} vertical gap={4} align="center">
          <div
            role="img"
            aria-label={`${alt} ${size.width}×${size.height}`}
            style={{
              boxSizing: "border-box",
              width: size.width,
              height: size.height,
              borderStyle: "solid",
              borderWidth: `${top}px ${right}px ${bottom}px ${left}px`,
              borderImage: `url("${src}") ${top} ${right} ${bottom} ${left} fill / ${top}px ${right}px ${bottom}px ${left}px stretch`,
              imageRendering: "pixelated",
            }}
          />
          <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>
            {size.width}×{size.height}
          </Typography.Text>
        </Flex>
      ))}
    </Flex>
  );
}
