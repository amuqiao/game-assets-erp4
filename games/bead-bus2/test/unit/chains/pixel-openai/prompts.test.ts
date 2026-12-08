// 付费出图的提示词（B2-0017 §4）：抽到的签全部写进提示词，不按主体类别过滤（物件也戴配饰、照取景与互动写）；物件词自带
// 冠词，不再叠一个。
import { describe, expect, test } from "vitest";
import type { Card } from "../../../../src/server/art/chains/pixel-openai/look.ts";
import { spritePrompt, wholePrompt } from "../../../../src/server/art/chains/pixel-openai/prompts.ts";
import { artSizeByKey } from "../../../../src/server/art/sizes.ts";

const S38 = artSizeByKey("s38x52");
const pizza: Card = {
  subject: "a slice of pizza",
  subject_kind: "object",
  framing: "half",
  framing_en: "shown from the waist up",
  interaction: "riding on a big fish",
  scene: "a kitchen",
  accessory: "headphones",
  scheme: "red and green",
  colors: 14,
};

describe("paid prompts", () => {
  test("an object gets every drawn slip: its accessory, framing and interaction", () => {
    for (const prompt of [wholePrompt(pizza, S38, []), spritePrompt(pizza, S38, 12, [])])
      for (const slip of ["a slice of pizza", "headphones", "riding on a big fish", "shown from the waist up"])
        expect(prompt).toContain(slip);
  });

  test("an object word keeps its own article: no doubled article", () => {
    expect(wholePrompt(pizza, S38, [])).not.toMatch(/\ba (cute )?a\b/);
  });

  test("a character wears its accessory too", () => {
    expect(wholePrompt({ ...pizza, subject: "cat", subject_kind: "character" }, S38, [])).toContain(
      "wearing headphones",
    );
  });
});
