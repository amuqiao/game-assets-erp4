// 关卡原件 → 试玩器要玩的关卡。每种失败都是带码的 PlayerError（报给宿主 `ERROR`），不留白页。
import { type Level, PALETTE, readLevelText } from "../../src/shared/index.ts";
import { shareOf } from "./artwork-load.ts";
import { PlayerError } from "./errors.ts";
import type { Gateway } from "./gateway.ts";

/** 全游戏调色板的 `#rrggbb`（关卡读取器按它核对原件里的颜色）。 */
const PALETTE_HEX = PALETTE.map((color) => color.hex);

/**
 * 关卡原件 → 读进来的关卡（与入库校验同一个读取器，含见证重放，B2-0003）。读取失败报 `PLAYER_LEVEL_INVALID`，
 * `message` 带第一条问题与总数（B2-0009 §4）。
 */
export function readPlayerLevel(text: string): Level {
  const read = readLevelText(text, PALETTE_HEX);
  if (read.ok) return read.level;
  const first = read.problems[0];
  throw new PlayerError(
    "PLAYER_LEVEL_INVALID",
    `关卡内容无效：${first?.message ?? "未知问题"}（共 ${read.problems.length} 条问题）`,
  );
}

export async function loadLevel(gateway: Gateway): Promise<Level> {
  await shareOf(gateway, "level");
  return readPlayerLevel(await (await gateway.content()).text());
}
