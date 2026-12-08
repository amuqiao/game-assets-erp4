// 写画面与提示词（B2-0005 §1.4、§3.5、§3.7，R59、R61）：抽卡、写故事请求与校验另测（test/unit/card）；这里测拼装（确定、第一处「N colors」= P 且在模型写的描述之前、透明与铺满只差事实句、禁令、长度上限）；以及
// `art_generate` 抽卡模式的编排与失败码。
import type { ChildOutcome, ReportDocument } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { artGenerate } from "../../module.ts";
import {
  ART_SIZES,
  ArtGenerateParams,
  artSizeByKey,
  assemblePrompt,
  CARDS,
  DEFAULT_PROMPT_CRAFTS,
  FINAL_PROMPT_MAX,
  PROMPT_CRAFTS,
  PROMPT_VERSION,
  promptColors,
  SCENE_MAX,
  SUBJECT_MAX,
} from "../../src/server/index.ts";
import { PALETTE } from "../../src/shared/palette.ts";
import { type Rgb, sectors, snowman } from "./support/images.ts";
import { evidence, failed, runOrchestrated, succeeded } from "./support/jobs.ts";
import { textsResult, writeMessageOf, writtenPictureFor } from "./support/plans.ts";

const BOLD = PROMPT_CRAFTS.get("bold");

const rgbOf = (key: string) => PALETTE.find((c) => c.key === key)?.rgb as unknown as Rgb;

const S17 = artSizeByKey("s17x18");
const S38 = artSizeByKey("s38x52");
/** 假供应商 `fake-multi` 读颜色数的写法（modules/images 的 fake-provider）：取第一处。 */
const firstColors = (prompt: string) => Number(/(\d+)\s+(?:distinct\s+)?colou?rs?/i.exec(prompt)?.[1]);

describe("final prompt", () => {
  test.each(ART_SIZES.map((s) => s.key))(
    "%s: deterministic; the first 'N colors' is P even when the subject names a count",
    (key) => {
      const size = artSizeByKey(key);
      const prompt = assemblePrompt(size, size.colors.min, "a cat in 3 colors", "dots", [], BOLD);
      expect(assemblePrompt(size, size.colors.min, "a cat in 3 colors", "dots", [], BOLD)).toBe(prompt);
      expect(firstColors(prompt)).toBe(size.colors.min);
      expect(prompt).toMatch(
        /no pixels, no grid, no dots, no beads, no halftone, no texture, no tiny details, no text, no frame\.$/,
      );
    },
  );

  test("the minimum shape (about 2 cells) and the outline (about 1 cell) follow the grid width", () => {
    expect(assemblePrompt(S17, 4, "a cat", null, [], BOLD)).toContain("at least 11.8% of the picture width");
    expect(assemblePrompt(S17, 4, "a cat", null, [], BOLD)).toContain("outlines about 5.9% of the picture width");
    expect(assemblePrompt(S38, 12, "a cat", null, [], BOLD)).toContain("at least 5.3% of the picture width");
    expect(assemblePrompt(S38, 12, "a cat", null, [], BOLD)).toContain("outlines about 2.6% of the picture width");
    expect(assemblePrompt(S38, 12, "a cat", null, [], BOLD)).toContain("a tiny 38 by 52 pixel thumbnail");
  });

  test("the program writes only facts: transparent or filled, colors; the model's text goes in as written", () => {
    const subject = assemblePrompt(S17, 4, "a red ladybug.", null, [], BOLD);
    expect(subject).toContain("on a fully transparent background");
    expect(subject).toContain("Use exactly 4 distinct colors for the subject, all flat");
    expect(subject).toContain("filling most of the picture: a red ladybug.\n");
    // 透明留空没有背景，即使传了也不写。
    expect(assemblePrompt(S17, 4, "a red ladybug", "stars", [], BOLD)).toBe(subject);
    const scene = assemblePrompt(S38, 12, "a frog singing into a microphone", "big stars and hearts on navy", [], BOLD);
    // 铺满：不透明整张插画，颜色数含背景（R63）。
    expect(scene).toContain("the whole canvas filled edge to edge, with an opaque background");
    expect(scene).toContain("Use exactly 12 distinct colors in total, background included, all flat");
    expect(scene).toContain(
      "filling most of the picture: a frog singing into a microphone.\nBackground: big stars and hearts on navy, drawn as a few big simple shapes.\n",
    );
    expect(assemblePrompt(S38, 12, "a frog", null, [], BOLD)).toContain("Background: one plain flat color.");
    // 不由程序写内容判断（R61），也不给色卡（量化到 25 色是程序的事）。
    for (const p of [subject, scene]) expect(p).not.toMatch(/70-80%|without any prop|#[0-9a-f]{6}/);
  });

  test("a prompt craft swaps only the style sentence; scenic also the background, and only for a filled picture", () => {
    const lines = (craft: string, scene: string | null) =>
      assemblePrompt(S38, 12, "a fox", scene, [], PROMPT_CRAFTS.get(craft)).split("\n");
    const bold = lines("bold", "stars");
    const shaded = lines("shaded", "stars");
    const scenic = lines("scenic", "stars");
    const differing = (a: string[], b: string[]) => a.flatMap((line, i) => (line === b[i] ? [] : [i]));
    expect(shaded).toHaveLength(bold.length);
    expect(differing(bold, shaded)).toHaveLength(1);
    // 分块背景：画法句同粗线平涂，只改背景句，且保留模型写的背景原文；没有背景原文时也不写「一种纯色」。
    expect(differing(bold, scenic)).toEqual([bold.findIndex((l) => l.startsWith("Background:"))]);
    expect(scenic.find((l) => l.startsWith("Background:"))).toContain("stars");
    expect(lines("scenic", null).join("\n")).not.toContain("one plain flat color");
    expect(() => assemblePrompt(S17, 4, "a fox", null, [], PROMPT_CRAFTS.get("scenic"))).toThrow(RangeError);
  });

  test("banned phrases end the prompt in order", () => {
    expect(assemblePrompt(S38, 12, "a fox", null, ["people", "text, letters or numbers"], BOLD)).toMatch(
      /no text, no frame, no people, no text, letters or numbers\.$/,
    );
  });

  test("the longest subject and rest with every ban stays within the limit, for every prompt craft", () => {
    for (const size of ART_SIZES)
      for (const craft of PROMPT_CRAFTS.entries.filter((s) => s.meta.compositions.includes(size.composition)))
        expect(
          assemblePrompt(
            size,
            size.colors.max,
            "x".repeat(SUBJECT_MAX),
            "y".repeat(SCENE_MAX),
            CARDS.promptBans.map((b) => b.en),
            craft,
          ).length,
        ).toBeLessThanOrEqual(FINAL_PROMPT_MAX);
  });
});

describe("prompt colors P (R43)", () => {
  test("a given count is used; otherwise the seed draws one inside the size's range, the same for the same seed", () => {
    expect(promptColors(S38, 7, 1)).toBe(7);
    for (const size of [S17, S38]) {
      // 留空与铺满都是该尺寸的颜色区间（铺满时 P 含背景，B2-0005 §3.6）。
      const range = size.colors;
      const drawn = new Set<number>();
      for (let seed = 0; seed < 200; seed += 1) {
        const p = promptColors(size, undefined, seed);
        expect(p).toBe(promptColors(size, undefined, seed));
        expect(p).toBeGreaterThanOrEqual(range.min);
        expect(p).toBeLessThanOrEqual(range.max);
        drawn.add(p);
      }
      expect(drawn.size).toBe(range.max - range.min + 1);
    }
  });
});

describe("art_generate params", () => {
  test("a hand-written picture gives title and subject together, and then no card overrides; colors stay in the size's range", () => {
    expect(ArtGenerateParams.safeParse({ size: "s17x18", title: "雪人" }).success).toBe(false);
    expect(
      ArtGenerateParams.safeParse({
        size: "s17x18",
        title: "雪人",
        subject_en: "a snowman",
        card: { subject: "cat" },
      }).success,
    ).toBe(false);
    expect(
      ArtGenerateParams.safeParse({ size: "s17x18", title: "雪人", subject_en: "a snowman", seed: 1 }).success,
    ).toBe(true);
    expect(ArtGenerateParams.safeParse({ size: "s17x18", colors: S17.colors.max }).success).toBe(true);
    expect(ArtGenerateParams.safeParse({ size: "s17x18", colors: S17.colors.max + 1 }).success).toBe(false);
    expect(ArtGenerateParams.safeParse({ size: "s17x18", subject_en: "一个雪人", title: "雪人" }).success).toBe(false);
    expect(ArtGenerateParams.safeParse({ size: "s17x18", pools: { subject: ["not-a-pool"] } }).success).toBe(false);
    expect(ArtGenerateParams.safeParse({ size: "s17x18", card: { nope: "x" } }).success).toBe(false);
    expect(ArtGenerateParams.parse({ size: "s17x18" })).toMatchObject({ candidates: 1, readability: true });
  });

  test("brief is for the drawn mode; a hand-written rest only for a hand-written filled picture", () => {
    const hand = { title: "雪人", subject_en: "a snowman" };
    expect(ArtGenerateParams.parse({ size: "s38x52", brief: " 冬天下雪 " })).toMatchObject({ brief: "冬天下雪" });
    expect(ArtGenerateParams.safeParse({ size: "s38x52", ...hand, brief: "冬天" }).success).toBe(false);
    expect(ArtGenerateParams.safeParse({ size: "s38x52", ...hand, scene_en: "big stars" }).success).toBe(true);
    expect(ArtGenerateParams.safeParse({ size: "s38x52", scene_en: "big stars" }).success).toBe(false);
    expect(ArtGenerateParams.safeParse({ size: "s17x18", ...hand, scene_en: "big stars" }).success).toBe(false);
    expect(
      ArtGenerateParams.safeParse({ size: "s17x18", ...hand, transparent: false, scene_en: "big stars" }).success,
    ).toBe(true);
    expect(ArtGenerateParams.safeParse({ size: "s38x52", time_of_day: "dusk" }).success).toBe(false);
  });

  test("each original image needs its own registered prompt craft; scenic only for a filled picture", () => {
    const ok = (p: object) => ArtGenerateParams.safeParse({ size: "s38x52", ...p }).success;
    expect(ok({ candidates: 3 })).toBe(true);
    expect(ok({ candidates: 4 })).toBe(false);
    expect(ok({ candidates: 2, prompt_crafts: ["shaded", "bold"] })).toBe(true);
    expect(ok({ candidates: 2, prompt_crafts: ["bold", "bold"] })).toBe(false);
    expect(ok({ candidates: 2, prompt_crafts: ["bold"] })).toBe(false);
    expect(ok({ prompt_crafts: ["watercolor"] })).toBe(false);
    expect(ok({ transparent: true, candidates: 2 })).toBe(true);
    expect(ok({ transparent: true, candidates: 3 })).toBe(false);
    expect(ok({ transparent: true, prompt_crafts: ["scenic"] })).toBe(false);
  });
});

describe("art_generate: card → write → prompt → buy", () => {
  const writeOk = (params: { readonly messages?: unknown }): ChildOutcome => ({
    state: "SUCCEEDED",
    job_id: "w",
    result: textsResult(writtenPictureFor(params)),
  });
  const run = (write: (params: { readonly messages?: unknown }) => ChildOutcome, seed = 5) =>
    runOrchestrated(
      artGenerate,
      { size: "s17x18", seed, candidates: 1, readability: false, card: { subject: "fox" } },
      {
        evidence: [evidence("ev-1", snowman())],
        children: (call) => (call.callKey === "write" ? write(call.params as { messages?: unknown }) : succeeded("1")),
      },
    );

  test("one low-effort text child, then the images with the assembled prompt; the artwork records the pick", async () => {
    const { output, submitted, steps } = await run(writeOk);
    expect(submitted.map((c) => [c.callKey, c.type, c.required])).toEqual([
      ["write", "texts.generate", false],
      ["candidate_1", "images.generate", false],
    ]);
    expect(steps).toEqual(["draw", "prompt", "assess"]);
    expect(writeMessageOf(submitted[0]?.params as { messages?: unknown })).toEqual({
      background: "transparent",
      subject: "fox",
    });
    expect(submitted[0]?.params).toMatchObject({ output: { name: "bead_story_illustration" } });
    const subject = "a fox rowing a teapot boat";
    expect((submitted[1]?.params as { prompt?: string } | undefined)?.prompt).toBe(
      assemblePrompt(
        S17,
        promptColors(S17, undefined, 5),
        subject,
        null,
        CARDS.bans,
        PROMPT_CRAFTS.get(DEFAULT_PROMPT_CRAFTS.SUBJECT[0]),
      ),
    );
    expect(output.items[0]?.attributes).toMatchObject({
      title: "茶壶小船",
      story_zh: "小狐狸把茶壶当船划。",
      subject_en: subject,
      card: expect.stringMatching(/^subject=fox;/),
      prompt_version: PROMPT_VERSION,
      vocab_version: CARDS.version,
      text_model: "fake-schema",
      image_model: "fake-flat",
    });
    const report = JSON.parse(new TextDecoder().decode(output.items[0]?.report?.bytes)) as ReportDocument;
    const titles = report.blocks.flatMap((b) => (b.kind === "SECTION" ? [b] : []));
    expect(titles.find((s) => s.title === "① 抽卡")?.summary).toBe("种子 5；题材 fox");
    // 透明留空：没有其余部分。
    expect(output.items[0]?.attributes).not.toHaveProperty("scene_en");
    expect(titles.find((s) => s.title === "② 写画面")?.summary).toMatch(
      /^fake-schema，推理 low，输入 500 \/ 输出 300 token$/,
    );
  });

  test("a filled picture: the facts and the brief go to the model; its rest goes into the prompt and onto the artwork", async () => {
    const { output, submitted } = await runOrchestrated(
      artGenerate,
      // 只测画面与提示词的接线，不加工。
      {
        size: "s38x52",
        seed: 5,
        candidates: 1,
        readability: false,
        brief: "冬天下雪",
        process: { crafts: ["base"], loop_steps: 0 },
      },
      {
        evidence: [evidence("ev-1", sectors(["j", "u", "o", "q", "w", "l"].map(rgbOf)))],
        children: (call) =>
          call.callKey === "write" ? writeOk(call.params as { messages?: unknown }) : succeeded("1"),
      },
    );
    const user = (submitted[0]?.params as { messages: { content: string }[] } | undefined)?.messages[1]?.content;
    expect(user).toContain("grid: 38x52\nbackground: filled\n");
    expect(user).toContain(`colors: ${promptColors(S38, undefined, 5)}\n`);
    expect(user).toContain("request: 冬天下雪");
    expect((submitted[1]?.params as { prompt?: string } | undefined)?.prompt).toContain(
      "Background: big yellow stars on dark blue,",
    );
    expect(output.items[0]?.attributes).toMatchObject({
      brief: "冬天下雪",
      scene_en: "big yellow stars on dark blue",
    });
  });

  test("every original image is bought with its own prompt craft; the artwork records the picked image's craft", async () => {
    const { output, submitted } = await runOrchestrated(
      artGenerate,
      {
        size: "s38x52",
        seed: 5,
        candidates: 2,
        readability: false,
        prompt_crafts: ["shaded", "scenic"],
        process: { crafts: ["base"], loop_steps: 0 },
      },
      {
        evidence: ["1", "2"].map((k) => evidence(`ev-${k}`, sectors(["j", "u", "o", "q", "w", "l"].map(rgbOf)))),
        children: (call) =>
          call.callKey === "write"
            ? writeOk(call.params as { messages?: unknown })
            : succeeded(call.callKey.replace("candidate_", "")),
      },
    );
    const prompts = submitted.slice(1).map((c) => (c.params as { prompt?: string }).prompt);
    expect(prompts).toHaveLength(2);
    expect(prompts[0]).not.toBe(prompts[1]);
    const attributes = output.items[0]?.attributes as Record<string, unknown>;
    expect(["shaded", "scenic"]).toContain(attributes.prompt_craft);
    expect(attributes.prompt_craft_version).toBe(PROMPT_CRAFTS.get(attributes.prompt_craft as string).version);
  });

  test("a write child that fails (refused, timed out or unusable) is BEAD_BUS2_WRITE_FAILED, nothing bought", async () => {
    for (const code of ["TEXT_PROVIDER_REJECTED", "TEXT_OUTPUT_INVALID"])
      await expect(run(() => failed(code))).rejects.toMatchObject({
        code: "BEAD_BUS2_WRITE_FAILED",
        detail: `write ${code}`,
      });
  });

  test("a written picture that does not check is BEAD_BUS2_WRITE_INVALID with the reasons, nothing bought", async () => {
    const bad = (params: { readonly messages?: unknown }): ChildOutcome => ({
      state: "SUCCEEDED",
      job_id: "w",
      result: textsResult({ ...writtenPictureFor(params), subject_en: "一只狐狸" }),
    });
    await expect(run(bad)).rejects.toMatchObject({
      code: "BEAD_BUS2_WRITE_INVALID",
      detail: "subject_en 只能用英文字符",
    });
  });
});
