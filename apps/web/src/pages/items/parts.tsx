// Small pieces the item library and the item detail share: the thumbnail (the API picks the picture, ADR-0024 §4 —
// `thumbnail.item_id`'s original — or the product's default picture when there is none), the product's icon, and
// the grade tag (titles from the ladder, reserved values from the dictionary).
import type { components } from "@erp4/api-types";
import { Image, theme } from "antd";
import { type GradeLadder, itemContentUrl } from "../../api/queries/items.ts";
import { StatusTag } from "../../components/status-tag.tsx";
import { APPEARANCE_ICONS, appearanceColors, DEFAULT_ICON } from "../../dicts/appearance.tsx";
import { RESERVED_GRADES } from "../../dicts/index.ts";

type Product = components["schemas"]["Product"];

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
  readonly thumbnail: { readonly item_id: string } | null;
  readonly product: Product | undefined;
  readonly alt: string;
  /** A square of this many pixels, or `cover`: the full width of a card at 4:3. */
  readonly size: number | "cover";
  /** Click to enlarge (the detail header); off in lists, where a click opens the item. */
  readonly preview?: boolean;
}

export function ItemThumb({ gameId, thumbnail, product, alt, size, preview = false }: ItemThumbProps) {
  const { token } = theme.useToken();
  const box =
    size === "cover"
      ? { width: "100%", aspectRatio: "4 / 3" }
      : { width: size, height: size, borderRadius: token.borderRadiusSM };
  if (thumbnail !== null) {
    const style = { ...box, display: "block", objectFit: "cover", background: token.colorFillQuaternary } as const;
    const src = itemContentUrl(gameId, thumbnail.item_id);
    return preview ? (
      <Image src={src} alt={alt} style={style} />
    ) : (
      <img src={src} alt={alt} loading="lazy" style={style} />
    );
  }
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

/** A grade by its ladder title; `UNGRADED` and `PENDING` are grey, the game's grades in the primary tint. */
export function GradeTag({ grade, ladder }: { readonly grade: string; readonly ladder: GradeLadder | undefined }) {
  const reserved = RESERVED_GRADES[grade];
  if (reserved !== undefined) return <StatusTag tone={reserved.tone}>{reserved.title}</StatusTag>;
  const title = ladder?.grades.find((g) => g.id === grade)?.title ?? grade;
  return <StatusTag tone={{ kind: "grade", graded: true }}>{title}</StatusTag>;
}
