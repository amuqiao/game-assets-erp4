// 关卡试玩入口（`level_play`，B2-0009 §1）：经网关取关卡、读取（含见证重放），用 Phaser 试玩；事件转给宿主。
import { startLevelPage } from "./level-start.ts";
import { PlayScene, type PlaySceneData } from "./scene/play-scene.ts";

await startLevelPage("level-play", PlayScene, (level, onEvent): PlaySceneData => ({ level, onEvent }));
