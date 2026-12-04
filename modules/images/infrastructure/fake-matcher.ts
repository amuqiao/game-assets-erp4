// 假匹配器（ADR-0019 §16）：免费、确定、不加载模型，供单元与集成测试。默认按「图的 sha256 + 标签」哈希出分数再归一化；
// 测试可传 `scores` 指定每条标签的分数（同样归一化），用来造「认得出 / 存疑」的场景。
import { createHash } from "node:crypto";
import type { ImageMatcher, RgbImage } from "../application/match.ts";

export const FAKE_MATCHER_MODEL = "fake-match";

export interface FakeMatcherOptions {
  /** 每条标签的非负分数（与 `labels` 同序）；缺省按哈希。 */
  readonly scores?: (image: RgbImage, labels: readonly string[]) => readonly number[];
}

function hashScores(image: RgbImage, labels: readonly string[]): number[] {
  const digest = createHash("sha256").update(image.data).digest("hex");
  return labels.map((label) => 1 + createHash("sha256").update(`${digest}\n${label}`).digest().readUInt32BE(0));
}

export function createFakeMatcher(options: FakeMatcherOptions = {}): ImageMatcher {
  return {
    model: FAKE_MATCHER_MODEL,
    async match(image, labels) {
      const scores = (options.scores ?? hashScores)(image, labels);
      const total = scores.reduce((sum, s) => sum + s, 0);
      if (scores.length !== labels.length || !(total > 0))
        throw new Error("fake matcher scores must be positive, one per label");
      return scores.map((s) => s / total);
    },
  };
}
