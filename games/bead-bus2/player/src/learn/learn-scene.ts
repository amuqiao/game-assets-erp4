// 学习版场景（`level_learn`，B2-0018 §8）：灰盒画面 + 学习版方案与版面。场景底座在 `view/cue-scene.ts`，这里只给学习版的形象。
import { LEARN_LAYOUT, LEARN_PLAN, LEARN_THEME } from "../../../src/shared/index.ts";
import { CueScene, type CueSceneData, type SceneKit, stepsPerFrame } from "../view/cue-scene.ts";
import { LEARN_POPUPS } from "./geometry.ts";
import { LearnPainter } from "./painter.ts";
import { CUE_SLOTS } from "./slots.ts";

export type LearnSceneData = CueSceneData;
export { stepsPerFrame };

const LEARN_KIT: SceneKit = {
  key: "level-learn",
  theme: LEARN_THEME,
  plan: LEARN_PLAN,
  layout: LEARN_LAYOUT,
  slots: CUE_SLOTS,
  popups: LEARN_POPUPS,
  makePainter: (scene, level, k, fx) => new LearnPainter(scene, level, k, LEARN_THEME, fx),
};

export class LearnScene extends CueScene {
  constructor() {
    super(LEARN_KIT);
  }
}
