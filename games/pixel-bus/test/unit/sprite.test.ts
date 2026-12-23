// 角色件（B2-0017 §3）：画面大小的透明层。描边占比（画边不算剪影）、角色评估（区间可调，不锁值，只比相对）、
// `validate_content`（尺寸等于预设、至少一颗珠子、读数与属性一致）。
import { describe, expect, test } from "vitest";
import { artworkPng } from "../../src/server/art/artwork-file.ts";
import { artSizeByKey } from "../../src/server/art/sizes.ts";
import {
  assessSprite,
  coverageOf,
  outlineShare,
  spriteAttributes,
  validateSpriteContent,
} from "../../src/server/art/sprite.ts";
import { outlinedSpriteGrid } from "./chains/pixel-openai/render.ts";

const S38 = artSizeByKey("s38x52");
const layer = () => outlinedSpriteGrid(38, 52);
/** 同一个小人，黑色全换成衣服的红：没有深色描边。 */
const unlined = () => {
  const g = layer();
  return { ...g, rows: g.rows.map((r) => r.replaceAll("a", "j")) };
};

describe("sprite readings", () => {
  test("a closed dark outline reads as full outline share; recoloring it lowers the share", () => {
    expect(outlineShare(layer())).toBe(1);
    expect(outlineShare(unlined())).toBeLessThan(outlineShare(layer()));
  });

  test("the picture edge is not a silhouette: a sprite cut by the bottom edge keeps its outline share", () => {
    const g = layer();
    // 下半截被画边裁掉：只留上面 30 行，再往下全是角色本体（红），底边那一行挨着画外。
    const cut = { ...g, height: 30, rows: g.rows.slice(0, 30) };
    expect(outlineShare(cut)).toBe(1);
  });

  test("the outlined sprite passes; without the outline it fails on outline and scores a larger loss", () => {
    const [a, b] = [assessSprite(layer(), 0.95), assessSprite(unlined(), 0.95)];
    expect(a.hit).toBe(true);
    expect(b.hit).toBe(false);
    expect(b.gaps.outline).toBeGreaterThan(0);
    expect(b.loss).toBeGreaterThan(a.loss);
  });

  test("coverage is the share of non-empty cells", () => {
    expect(coverageOf({ width: 2, height: 2, rows: ["a.", ".."] })).toBe(0.25);
    expect(coverageOf(layer())).toBeGreaterThan(0);
  });
});

describe("sprite validate_content", () => {
  const attrs = () => spriteAttributes("a test cat", S38, layer(), 0.95);

  test("the attributes it produces match the content", () => {
    expect(validateSpriteContent(artworkPng(layer()), attrs())).toEqual([]);
  });

  test("a layer not of the preset size, an empty layer, or a reading that is not the content's is refused", () => {
    expect(validateSpriteContent(artworkPng(outlinedSpriteGrid(28, 44)), attrs())[0]).toMatch(/预设/);
    const empty = { width: 38, height: 52, rows: Array.from({ length: 52 }, () => ".".repeat(38)) };
    expect(validateSpriteContent(artworkPng(empty), attrs())[0]).toMatch(/没有一颗珠子/);
    expect(validateSpriteContent(artworkPng(layer()), { ...attrs(), outline: 0.5 })[0]).toMatch(/outline/);
  });
});
