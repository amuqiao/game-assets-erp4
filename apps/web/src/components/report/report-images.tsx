// 报告的 IMAGES 块（ADR-0023 §2，ADR-0032 §2 白名单）：一组缩略图，点击放大（antd `Image.PreviewGroup`，同块的图左右
// 切换）。来源二选一：EVIDENCE 是本游戏的生图证据（M2 取图，平滑缩放），INLINE 是报告里内嵌的小 PNG（像素网格，按像素
// 放大）。`highlight` 用强调色描边；证据已清理（410）时显示「原图已清理」。取证据要知道游戏，由报告所在页面经
// `ReportGame` 给出。
import type { components } from "@erp4/api-types";
import { Flex, Image, Typography, theme } from "antd";
import { cloneElement, createContext, type ReactElement, useContext } from "react";
import { evidenceContentUrl } from "../../lib/urls.ts";

type ImagesBlock = Extract<components["schemas"]["ReportBlock"], { kind: "IMAGES" }>;
type Tile = ImagesBlock["images"][number];

/** 报告所属的游戏：EVIDENCE 来源按它取图。 */
export const ReportGame = createContext<string | null>(null);

/** 缩略图边长（像素）。 */
const THUMB = 120;

/** 证据取不到时的占位（antd `Image` 的 `fallback`）：一张写着「原图已清理」的 SVG。 */
const CLEARED = `data:image/svg+xml;utf8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${THUMB}" height="${THUMB}"><rect width="100%" height="100%" fill="#f5f5f5"/><text x="50%" y="50%" text-anchor="middle" dominant-baseline="middle" font-size="13" fill="#999">原图已清理</text></svg>`,
)}`;

function srcOf(tile: Tile, gameId: string | null): string {
  if (tile.source.kind === "INLINE") return `data:${tile.source.media_type};base64,${tile.source.data}`;
  if (gameId === null) throw new Error("ReportGame is not provided: an EVIDENCE image needs the report's game");
  return evidenceContentUrl(gameId, tile.source.evidence_id);
}

export function ReportImages({ block }: { readonly block: ImagesBlock }) {
  const { token } = theme.useToken();
  const gameId = useContext(ReportGame);
  return (
    <Flex vertical gap={4}>
      {block.title === undefined ? null : <Typography.Text strong>{block.title}</Typography.Text>}
      <Image.PreviewGroup
        preview={{
          // 内嵌的像素网格只有几十像素：预览里按像素放大到视口约七成高（原图照常显示）。
          imageRender: (node, { current }) =>
            block.images[current]?.source.kind === "INLINE"
              ? cloneElement(node as ReactElement<{ style?: object }>, {
                  style: {
                    ...(node as ReactElement<{ style?: object }>).props.style,
                    height: "70vh",
                    width: "auto",
                    imageRendering: "pixelated",
                  },
                })
              : node,
        }}
      >
        <Flex wrap gap="small">
          {block.images.map((tile, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: tiles have no id and keep their order
            <figure key={index} style={{ margin: 0, width: THUMB }}>
              <Image
                src={srcOf(tile, gameId)}
                alt={tile.label}
                width={THUMB}
                height={THUMB}
                fallback={CLEARED}
                style={{
                  objectFit: "contain",
                  background: token.colorFillQuaternary,
                  borderRadius: token.borderRadiusSM,
                  imageRendering: tile.source.kind === "INLINE" ? "pixelated" : "auto",
                  outline: tile.highlight === true ? `2px solid ${token.colorWarning}` : undefined,
                  outlineOffset: 1,
                }}
              />
              <figcaption style={{ fontSize: token.fontSizeSM, lineHeight: 1.4, marginTop: 4 }}>
                <Typography.Text strong={tile.highlight === true}>
                  {tile.highlight === true ? "★ " : ""}
                  {tile.label}
                </Typography.Text>
                {tile.caption === undefined ? null : (
                  <Typography.Text type="secondary" style={{ display: "block", fontSize: token.fontSizeSM }}>
                    {tile.caption}
                  </Typography.Text>
                )}
              </figcaption>
            </figure>
          ))}
        </Flex>
      </Image.PreviewGroup>
    </Flex>
  );
}
