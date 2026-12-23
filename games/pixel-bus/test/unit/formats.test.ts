import { expect, test } from "vitest";
import { pixelBusGame } from "../../module.ts";
import {
  EXPORT_FORMAT_PREFIX,
  exportFormat,
  MOTION_FORMAT,
  PACK_FORMAT,
  PALETTE_FACE_FORMAT,
  RULE_VECTOR_FORMAT,
  SKIN_SELECTION_FORMAT,
} from "../../src/shared/formats.ts";
import { LEVEL_FORMAT, PUBLISHED_LEVEL_FORMAT } from "../../src/shared/index.ts";

// 金样本：这些字符串已写进原件、交付包与导出档案。改动任何一个值，必须同时提供旧数据的升级步骤，
// 不能只改这里的断言。
test("data format names keep their golden values", () => {
  expect({
    motion: MOTION_FORMAT,
    skinSelection: SKIN_SELECTION_FORMAT,
    paletteFace: PALETTE_FACE_FORMAT,
    pack: PACK_FORMAT,
    ruleVector: RULE_VECTOR_FORMAT,
    exportPrefix: EXPORT_FORMAT_PREFIX,
    exportClient: exportFormat("client"),
    exportPort: exportFormat("port"),
    // 锁定副本 core/ 内的格式名，这里只监视，不在游戏端改动。
    level: LEVEL_FORMAT,
    publishedLevel: PUBLISHED_LEVEL_FORMAT,
  }).toEqual({
    motion: "pixel-bus.motion@1",
    skinSelection: "pixel-bus.skin-selection/1",
    paletteFace: "pixel-bus.palette-face@1",
    pack: "pixel-bus-pack@3",
    ruleVector: "pixel-bus-rule-vector@3",
    exportPrefix: "pixel-bus.",
    exportClient: "pixel-bus.client",
    exportPort: "pixel-bus.port",
    level: "pixel-bus-level@2",
    publishedLevel: "pixel-bus-published-level@2",
  });
});

test("registered exporters use the golden export formats", () => {
  expect(pixelBusGame.exporters?.map((e) => e.format).sort()).toEqual(["pixel-bus.client", "pixel-bus.port"]);
});
