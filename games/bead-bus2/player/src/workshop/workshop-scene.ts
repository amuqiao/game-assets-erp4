// 二创场景（`level_workshop`，B2-0018 §8）：拼豆工坊。节奏（`LEARN_PLAN`）、版面（`LEARN_LAYOUT`）、cue → 槽表、命中与
// 学习版相同，只换形象：主题 `WORKSHOP_THEME`、画家 `WorkshopPainter`、弹窗几何。场景底座见 `view/cue-scene.ts`。
import { LEARN_LAYOUT, LEARN_PLAN, WORKSHOP_THEME } from "../../../src/shared/index.ts";
import { CUE_SLOTS } from "../learn/slots.ts";
import { CueScene, type CueSceneData, type SceneKit } from "../view/cue-scene.ts";
import { WorkshopPainter } from "./painter.ts";
import { WORKSHOP_POPUPS } from "./popups.ts";

export type WorkshopSceneData = CueSceneData;

const WORKSHOP_KIT: SceneKit = {
  key: "level-workshop",
  theme: WORKSHOP_THEME,
  plan: LEARN_PLAN,
  layout: LEARN_LAYOUT,
  slots: CUE_SLOTS,
  popups: WORKSHOP_POPUPS,
  makePainter: (scene, level, k, fx) => new WorkshopPainter(scene, level, k, WORKSHOP_THEME, fx, LEARN_LAYOUT),
};

export class WorkshopScene extends CueScene {
  constructor() {
    super(WORKSHOP_KIT);
  }
}
