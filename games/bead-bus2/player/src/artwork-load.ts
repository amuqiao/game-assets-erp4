// 取分享与画作：不引用共用规则（`src/shared`），画作查看入口因此不带关卡读取器与求解器，保持很小。
import { PlayerError } from "./errors.ts";
import type { Gateway } from "./gateway.ts";

/** 分享的件必须是试玩器声明的产品。 */
export async function shareOf(gateway: Gateway, product: string) {
  const share = await gateway.share();
  if (share.product.id !== product)
    throw new PlayerError("PLAYER_WRONG_PRODUCT", `这个试玩器只能打开「${product}」，分享的是「${share.product.id}」`);
  return share;
}

export interface ArtworkImage {
  readonly title: string;
  readonly blob: Blob;
}

export async function loadArtwork(gateway: Gateway): Promise<ArtworkImage> {
  const share = await shareOf(gateway, "artwork");
  const blob = await gateway.content();
  if (blob.type !== "image/png")
    throw new PlayerError("PLAYER_ARTWORK_INVALID", `画作应为 image/png，实际是 ${blob.type || "未知类型"}`);
  return { title: share.item.title, blob };
}
