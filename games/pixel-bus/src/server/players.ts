import { definePlayer } from "@erp4/sdk";

/** 试玩器声明。 */

export const levelPlayer = definePlayer({
  id: "level_play",
  title: "关卡试玩",
  products: ["level"],
  uses: ["PLAY"],
  entry: "level.html",
});

export const levelPreviewPlayer = definePlayer({
  id: "level_preview",
  title: "关卡预览",
  products: ["level"],
  uses: ["PREVIEW"],
  entry: "level-preview.html",
});

export const artworkPlayer = definePlayer({
  id: "artwork_view",
  title: "画作查看",
  products: ["artwork"],
  uses: ["PREVIEW"],
  entry: "artwork.html",
});

export const motionPlayer = definePlayer({
  id: "motion_view",
  title: "程序动效试播",
  products: ["procedural_motion"],
  uses: ["PLAY", "PREVIEW"],
  entry: "motion.html",
});
