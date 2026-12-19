import { MotionConfigError, readMotion } from "../../src/shared/motion/config.ts";
import { PlayerError } from "./errors.ts";
import type { Gateway } from "./gateway.ts";

export async function loadMotion(gateway: Gateway, signal: AbortSignal) {
  signal.throwIfAborted();
  const context = await gateway.share();
  signal.throwIfAborted();
  if (
    context.game.id !== "bead-bus2" ||
    context.product.id !== "procedural_motion" ||
    context.share.player_id !== "motion_view"
  )
    throw new PlayerError("PLAYER_WRONG_PRODUCT", "这个播放器只能打开珠车 2 的程序动效");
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
