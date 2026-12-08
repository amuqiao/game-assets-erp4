// 二创入口（`level_workshop`，B2-0018 §8）：取关卡的方式与学习版相同，场景换成拼豆工坊，音效沿用学习版的发声管理，
// 只换工坊音色（木质的「嗒」、熨斗的「嘶」）与主题里的音量参数。
import { WORKSHOP_THEME } from "../../../src/shared/index.ts";
import { attachSfx } from "../audio/player.ts";
import { startLevelPage } from "../level-start.ts";
import { WorkshopScene, type WorkshopSceneData } from "./workshop-scene.ts";

// 音频自己建 AudioContext，不经 Phaser：第一次 pointerdown 才创建，之前的 cue 不发声。
const sfx = attachSfx(window, WORKSHOP_THEME.sfx, "workshop");

await startLevelPage(
  "level-workshop",
  WorkshopScene,
  (level, onEvent): WorkshopSceneData => ({ level, onEvent, onCues: (cues) => sfx.handleCues(cues) }),
);
