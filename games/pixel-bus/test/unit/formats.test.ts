import { expect, test } from "vitest";
import { pixelBusGame } from "../../module.ts";
import {
  LEVEL_EXPORT_FORMAT,
  MOTION_FORMAT,
  PACK_FORMAT,
  PALETTE_FACE_FORMAT,
  SKIN_SELECTION_FORMAT,
} from "../../src/shared/formats.ts";
import { LEVEL_FORMAT, PUBLISHED_LEVEL_FORMAT } from "../../src/shared/index.ts";

// 格式名约束正式交付物，变更时配套更新两端合同并重新交付。
test("data format names keep their golden values", () => {
  expect({
    motion: MOTION_FORMAT,
    skinSelection: SKIN_SELECTION_FORMAT,
    paletteFace: PALETTE_FACE_FORMAT,
    pack: PACK_FORMAT,
    exportClient: LEVEL_EXPORT_FORMAT,
    // 锁定副本 core/ 内的格式名，这里只监视，不在游戏端改动。
    level: LEVEL_FORMAT,
    publishedLevel: PUBLISHED_LEVEL_FORMAT,
  }).toEqual({
    motion: "pixel-bus.motion@1",
    skinSelection: "pixel-bus.skin-selection/1",
    paletteFace: "pixel-bus.palette-face@1",
    pack: "pixel-bus-pack@4",
    exportClient: "pixel-bus.client",
    level: "pixel-bus-level@2",
    publishedLevel: "pixel-bus-published-level@2",
  });
});

test("registered exporters use the golden export formats", () => {
  expect(pixelBusGame.exporters?.map((e) => e.format).sort()).toEqual(["pixel-bus.client"]);
});
