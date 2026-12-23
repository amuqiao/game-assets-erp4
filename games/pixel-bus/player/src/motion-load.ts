import { GAME_ID } from "../../src/shared/game.ts";
import { draftMotion, MotionConfigError, readMotion } from "../../src/shared/motion/config.ts";
import { PlayerError } from "./errors.ts";
import type { Gateway } from "./gateway.ts";

// 草稿不创建分享，也不能借用令牌读取已登记的原件。
export function loadDraft(hash: string) {
  try {
    if (!hash.startsWith("#draft=") || hash.length > 2048 || hash.includes("&")) throw Error("Invalid draft");
    const config = draftMotion(JSON.parse(decodeURIComponent(hash.slice(7))));
    return { title: "动效预览", purpose: "DRAFT" as const, config };
  } catch {
    throw new PlayerError("PLAYER_MOTION_DRAFT_INVALID", "请检查模板、颜色和动效参数范围");
  }
}
export async function loadMotion(gateway: Gateway | { draft: string }, signal: AbortSignal) {
  signal.throwIfAborted();
  if ("draft" in gateway) return loadDraft(gateway.draft);
  const context = await gateway.share();
  signal.throwIfAborted();
  if (
    context.game.id !== GAME_ID ||
    context.product.id !== "procedural_motion" ||
    context.share.player_id !== "motion_view"
  )
    throw new PlayerError("PLAYER_WRONG_PRODUCT", "这个播放器只能打开 Pixel Bus 的程序动效");
  const purpose = context.share.purpose;
  if (purpose !== "PLAY" && purpose !== "PREVIEW")
    throw new PlayerError("PLAYER_MOTION_PURPOSE_INVALID", "程序动效分享的用途无效");
  const blob = await gateway.content();
  signal.throwIfAborted();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  signal.throwIfAborted();
  try {
    return { title: context.item.title, purpose, config: readMotion(bytes) };
  } catch (cause) {
    if (!(cause instanceof MotionConfigError)) throw cause;
    throw new PlayerError(
      "PLAYER_MOTION_INVALID",
      `程序动效内容无效：${cause instanceof Error ? cause.message : String(cause)}`,
    );
  }
}
