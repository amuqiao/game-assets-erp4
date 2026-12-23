// Item display pieces shared by every page that shows items (素材库, 件详情, 生产记录, Job 详情, 首页, 选件器): the
// thumbnail (the API picks the picture, ADR-0024 §4 — `thumbnail.item_id`'s original — or the product's default picture
// when there is none), the product's icon, and the grade tag (titles from the ladder, reserved values from the
// dictionary). Pure display over antd `Image` / `Tag`; moved here from the item library so pages stay independent.
import type { components } from "@erp4/api-types";
import { Image, theme } from "antd";
import type { GradeLadder } from "../../api/queries/items.ts";
import { APPEARANCE_ICONS, appearanceColors, DEFAULT_ICON } from "../../dicts/appearance.tsx";
import { RESERVED_GRADES } from "../../dicts/index.ts";
import type { AudioCover } from "../../lib/audio.ts";
import { itemContentUrl, modelRenderUrl } from "../../lib/urls.ts";
import { StatusTag } from "../status-tag.tsx";
import { AudioThumb } from "./item-thumb-audio.tsx";

type Product = components["schemas"]["Product"];

export const isModelProduct = (product: { media: { content: readonly string[] } } | undefined) =>
  product?.media.content.includes("model/gltf-binary") === true;

export function ProductIcon({ product, size }: { readonly product: Product | undefined; readonly size?: number }) {
  const { token } = theme.useToken();
  const Icon = product?.appearance?.icon ? APPEARANCE_ICONS[product.appearance.icon] : DEFAULT_ICON;
  const { fg } = appearanceColors(token, product?.appearance?.color ?? null);
  return (
    <span aria-hidden style={{ color: fg, fontSize: size }}>
      <Icon />
    </span>
  );
}

export interface ItemThumbProps {
  readonly gameId: string;
  readonly thumbnail: { readonly item_id: string; readonly render_id?: string } | null;
  readonly product: Product | undefined;
  readonly alt: string;
  /** A square of this many pixels, or `cover`: the full width of a card at 4:3. */
  readonly size: number | "cover";
  /** Click to enlarge (the detail header); off in lists, where a click opens the item. */
  readonly preview?: boolean;
  /** 音频件（`audioCoverOf`）：画波形（没有就产品图标）加 ▶，不画图片；点 ▶ 试听（ADR-0042 §12）。 */
  readonly audio?: AudioCover | undefined;
}

export function ItemThumb({ gameId, thumbnail, product, alt, size, preview = false, audio }: ItemThumbProps) {
  const { token } = theme.useToken();
  const box =
    size === "cover"
      ? { width: "100%", aspectRatio: "4 / 3" }
      : { width: size, height: size, borderRadius: token.borderRadiusSM };
  if (audio !== undefined) {
    const { bg } = appearanceColors(token, product?.appearance?.color ?? null);
    const icon = <ProductIcon product={product} size={Math.round((size === "cover" ? 80 : size) * 0.5)} />;
    return <AudioThumb audio={audio} alt={alt} box={box} background={bg} icon={icon} />;
  }
  if (thumbnail !== null) {
    // Pixel art scaled up stays crisp instead of blurred by smooth interpolation (the games' pictures are pixel grids).
    const style = {
      ...box,
      display: "block",
      objectFit: "contain",
      imageRendering: thumbnail.render_id ? "auto" : "pixelated",
      background: token.colorFillQuaternary,
    } as const;
    const src = thumbnail.render_id
      ? modelRenderUrl(gameId, thumbnail.item_id, thumbnail.render_id)
      : itemContentUrl(gameId, thumbnail.item_id);
    return preview ? (
      <Image src={src} alt={alt} style={style} />
    ) : (
      <img src={src} alt={alt} loading="lazy" style={style} />
    );
  }
  if (isModelProduct(product))
    return (
      <div
        role="img"
        aria-label={`${alt}（待生成预览）`}
        style={{
          ...box,
          display: "grid",
          placeItems: "center",
          background: token.colorFillQuaternary,
          color: token.colorTextSecondary,
          fontSize: 12,
          textAlign: "center",
        }}
      >
        待出图
      </div>
    );
  // The default picture: the product's icon on its category colour.
  const { bg } = appearanceColors(token, product?.appearance?.color ?? null);
  const iconSize = size === "cover" ? 40 : Math.round(size * 0.5);
  return (
    <div
      role="img"
      aria-label={`${alt}（无缩略图）`}
      style={{ ...box, display: "flex", alignItems: "center", justifyContent: "center", background: bg, flex: "none" }}
    >
      <ProductIcon product={product} size={iconSize} />
    </div>
  );
}

/**
 * 产品有没有档位阶梯：阶梯来源为 NONE（代码未启用分级）的产品不分级，件详情、列表与卡片都不显示档位，
 * 免得满屏「未分级」（ADR-0034 §2、§8）。阶梯还没读到时也先不显示。
 */
export const hasGradeLadder = (ladder: GradeLadder | undefined): ladder is GradeLadder =>
  ladder !== undefined && ladder.source !== "NONE";

/** A grade by its ladder title; `UNGRADED` and `PENDING` are grey, the game's grades in the primary tint. */
export function GradeTag({ grade, ladder }: { readonly grade: string; readonly ladder: GradeLadder | undefined }) {
  if (!hasGradeLadder(ladder)) return null;
  const reserved = RESERVED_GRADES[grade];
  if (reserved !== undefined) return <StatusTag tone={reserved.tone}>{reserved.title}</StatusTag>;
  const title = ladder.grades.find((g) => g.id === grade)?.title ?? grade;
  return <StatusTag tone={{ kind: "grade", graded: true }}>{title}</StatusTag>;
}
