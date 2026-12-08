// 学习版入口（`level_learn`，B2-0018 §8）：取关卡的方式与试玩器 1 相同，场景换成灰盒学习版，并接上 WebAudio 合成音。
import { LEARN_THEME } from "../../../src/shared/index.ts";
import { attachSfx } from "../audio/player.ts";
import { startLevelPage } from "../level-start.ts";
import { LearnScene, type LearnSceneData } from "./learn-scene.ts";

// 音频自己建 AudioContext，不经 Phaser（`boot.ts` 的 `noAudio` 不动）：第一次 pointerdown 才创建，之前的 cue 不发声。
const sfx = attachSfx(window, LEARN_THEME.sfx);

await startLevelPage(
  "level-learn",
  LearnScene,
  (level, onEvent): LearnSceneData => ({ level, onEvent, onCues: (cues) => sfx.handleCues(cues) }),
);
