// 角色件（B2-0017 §2、§4）：描边占比、角色评估（区间可调，不锁值，只比相对）、`validate_content`。
import { describe, expect, test } from "vitest";
import { artworkPng } from "../../src/server/art/artwork-file.ts";
import { trimToContent } from "../../src/server/art/chains/pixel-openai/sprite-openai.ts";
import {
  assessSprite,
  outlineShare,
  SPRITE_SIDE_MAX,
  spriteAttributes,
  validateSpriteContent,
} from "../../src/server/art/sprite.ts";
import { outlinedSpriteGrid } from "./chains/pixel-openai/render.ts";

const trimmed = () => {
  const t = trimToContent(outlinedSpriteGrid());
  if (t === null) throw new Error("fixture is empty");
  return t.grid;
};
/** 同一个小人，黑色全换成衣服的红：没有深色描边。 */
const unlined = () => {
  const g = trimmed();
  return { ...g, rows: g.rows.map((r) => r.replaceAll("a", "j")) };
};

describe("sprite readings", () => {
  test("a closed dark outline reads as full outline share; recoloring it lowers the share", () => {
    expect(outlineShare(trimmed())).toBe(1);
    expect(outlineShare(unlined())).toBeLessThan(outlineShare(trimmed()));
  });

  test("the outlined sprite passes; without the outline it fails on outline and scores a larger loss", () => {
    const [a, b] = [assessSprite(trimmed(), 0.95), assessSprite(unlined(), 0.95)];
    expect(a.hit).toBe(true);
    expect(b.hit).toBe(false);
    expect(b.gaps.outline).toBeGreaterThan(0);
    expect(b.loss).toBeGreaterThan(a.loss);
  });

  test("trimming drops the empty margin and reports the offset", () => {
    const t = trimToContent(outlinedSpriteGrid(28, 44));
    expect(t).toMatchObject({ left: 2, top: 2, grid: { width: 24, height: 40 } });
    expect(trimToContent({ width: 2, height: 1, rows: [".."] })).toBeNull();
  });
});

describe("sprite validate_content", () => {
  const attrs = () => spriteAttributes("a test cat", trimmed(), 0.95);

  test("the attributes it produces match the content", () => {
    expect(validateSpriteContent(artworkPng(trimmed()), attrs())).toEqual([]);
  });

  test("an empty margin, an oversized grid, or a reading that is not the content's is refused", () => {
    expect(validateSpriteContent(artworkPng(outlinedSpriteGrid()), attrs())[0]).toMatch(/包围盒/);
    const big = {
      width: 4,
      height: SPRITE_SIDE_MAX + 1,
      rows: Array.from({ length: SPRITE_SIDE_MAX + 1 }, () => "aaaa"),
    };
    expect(validateSpriteContent(artworkPng(big), attrs())[0]).toMatch(/至多/);
    expect(validateSpriteContent(artworkPng(trimmed()), { ...attrs(), outline: 0.5 })[0]).toMatch(/outline/);
  });
});
