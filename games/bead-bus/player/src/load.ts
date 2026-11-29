// Turning gateway responses into what the players draw. Every failure is a coded PlayerError (reported to the host as
// `ERROR`), never a blank page.
import { parseLevel, type TestLevel } from "../../src/shared/index.ts";
import { PlayerError } from "./errors.ts";
import type { Gateway } from "./gateway.ts";

/** The shared item must be of the product the player was declared for. */
async function shareOf(gateway: Gateway, product: string) {
  const share = await gateway.share();
  if (share.product.id !== product)
    throw new PlayerError("PLAYER_WRONG_PRODUCT", `这个试玩器只能打开「${product}」，分享的是「${share.product.id}」`);
  return share;
}

export async function loadLevel(gateway: Gateway): Promise<TestLevel> {
  await shareOf(gateway, "level");
  const text = await (await gateway.content()).text();
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new PlayerError("PLAYER_LEVEL_INVALID", "关卡内容不是 JSON");
  }
  const parsed = parseLevel(value);
  if (!parsed.ok) throw new PlayerError("PLAYER_LEVEL_INVALID", `关卡内容无效：${parsed.problems.join("；")}`);
  return parsed.level;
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
