// 抽签、写画面与提示词（B2-0005 §1、§3.5、§3.7，R59、R61）：按种子抽候选（确定、不重复、只抽可用词、按池筛选）；写画面
// 请求（禁令、user 消息里的事实与补充要求、低推理、schema 不用 pattern、铺满才有其余部分）；校验（挑的必须是候选、长度、
// ASCII）；拼装（确定、第一处「N colors」= P 且在模型写的描述之前、透明与铺满只差事实句、禁令、长度上限）；以及
// `art_generate` 抽签模式的编排与失败码。
import type { ChildOutcome, ReportDocument } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { artGenerate } from "../../module.ts";
import {
  ART_SIZES,
  ArtGenerateParams,
  artSizeByKey,
  assemblePrompt,
  CHOICES,
  checkPicture,
  type Draw,
  drawChoices,
  FINAL_PROMPT_MAX,
  PALETTE_NAMES,
  PROMPT_PALETTE,
  PROMPT_VERSION,
  parseVocabData,
  promptColorRange,
  promptColors,
  SCENE_MAX,
  SUBJECT_MAX,
  VOCAB,
  writeRequest,
} from "../../src/server/index.ts";
import { PALETTE } from "../../src/shared/palette.ts";
import { type Rgb, sectors, snowman } from "./support/images.ts";
import { evidence, failed, runOrchestrated, succeeded } from "./support/jobs.ts";
import { textsResult, writeMessageOf, writtenPictureFor } from "./support/plans.ts";

const rgbOf = (key: string) => PALETTE.find((c) => c.key === key)?.rgb as unknown as Rgb;

const S17 = artSizeByKey("s17x18");
const S38 = artSizeByKey("s38x52");
/** 假供应商 `fake-multi` 读颜色数的写法（modules/images 的 fake-provider）：取第一处。 */
const firstColors = (prompt: string) => Number(/(\d+)\s+(?:distinct\s+)?colou?rs?/i.exec(prompt)?.[1]);

const DRAW: Draw = {
  characters: [
    { pool: "animal", word: "fox" },
    { pool: "fantasy", word: "phoenix" },
  ],
  pairings: [
    { pool: "prop", word: "teapot", kind: "object" },
    { pool: "place", word: "bakery", kind: "scene" },
  ],
};
const WRITTEN = {
  plan: "subject 30x40; head 14x12; tray 10x4",
  character: "phoenix",
  pairing: "bakery",
  title: "凤凰烤面包",
  story_zh: "炉子坏了，凤凰用尾巴烤好了一炉面包。",
  subject_en: "a phoenix holding up a tray of fresh bread",
};

describe("draw", () => {
  test("the seed decides the candidates: CHOICES distinct characters and pairings, only available words", () => {
    const a = drawChoices(VOCAB.characterPools, VOCAB.pairingPools, 7);
    expect(a).toEqual(drawChoices(VOCAB.characterPools, VOCAB.pairingPools, 7));
    expect(a).not.toEqual(drawChoices(VOCAB.characterPools, VOCAB.pairingPools, 8));
    expect(a?.characters).toHaveLength(CHOICES);
    expect(a?.pairings).toHaveLength(CHOICES);
    expect(new Set(a?.characters.map((c) => c.word)).size).toBe(CHOICES);
    for (const c of a?.characters ?? [])
      expect(VOCAB.characterPools.find((p) => p.id === c.pool)?.available).toContain(c.word);
    for (const p of a?.pairings ?? []) {
      const pool = VOCAB.pairingPools.find((q) => q.id === p.pool);
      expect(pool?.available).toContain(p.word);
      expect(p.kind).toBe(pool?.kind);
    }
  });

  test("only the given pools take part; fewer words than CHOICES gives what there is; none gives null", () => {
    const fantasy = VOCAB.characterPools.filter((p) => p.id === "fantasy");
    const draw = drawChoices(fantasy, VOCAB.pairingPools, 3);
    expect(new Set(draw?.characters.map((c) => c.pool))).toEqual(new Set(["fantasy"]));
    const data = parseVocabData(
      { a: { name: "甲", words: ["fox", "cat"] } },
      { b: { name: "乙", kind: "object", words: ["kite"] } },
      { word_rules: [{ id: "no_cat", title: "猫", status: "banned", note: "", words: ["cat"] }], prompt_bans: [] },
      "{{bans}}",
    );
    expect(drawChoices(data.characterPools, data.pairingPools, 1)).toEqual({
      characters: [{ pool: "a", word: "fox" }],
      pairings: [{ pool: "b", word: "kite", kind: "object" }],
    });
    expect(drawChoices([], data.pairingPools, 1)).toBeNull();
  });
});

describe("write request and check", () => {
  test("system prompt with the bans filled in; the facts and candidates in the user message; effort low", () => {
    const request = writeRequest(DRAW, S17, 4, null, "rules\n{{bans}}end", ["people"]);
    expect(request.messages[0]?.content).toBe("rules\n- Never write about people.\nend");
    expect(writeRequest(DRAW, S17, 4, null, "rules\n{{bans}}end", []).messages[0]?.content).toBe("rules\nend");
    expect(writeMessageOf(request)).toEqual({
      grid: "17x18",
      background: "transparent",
      colors: 4,
      characters: [
        { pool: "animal", character: "fox" },
        { pool: "fantasy", character: "phoenix" },
      ],
      pairings: [
        { pairing: "teapot", kind: "object" },
        { pairing: "bakery", kind: "scene" },
      ],
    });
    expect(request).toMatchObject({ output: { kind: "JSON", name: "bead_picture" }, reasoning_effort: "low" });
    // 挑选是候选的枚举；假供应商 fake-schema 不认 pattern：长度与 ASCII 由代码校验。
    expect(request.output).toMatchObject({
      schema: { properties: { character: { enum: ["fox", "phoenix"] }, pairing: { enum: ["teapot", "bakery"] } } },
    });
    expect(JSON.stringify(request.output)).not.toContain("pattern");
    // 透明留空没有其余部分可写，schema 里就没有这一项；铺满才有。补充要求原样进 user 消息。
    expect(request.output).not.toHaveProperty("schema.properties.scene_en");
    const filled = writeRequest(DRAW, S38, 9, "冬天下雪", "{{bans}}", []);
    expect(filled.output).toHaveProperty("schema.properties.scene_en");
    expect(writeMessageOf(filled)).toMatchObject({
      grid: "38x52",
      background: "filled",
      colors: 9,
      request: "冬天下雪",
    });
  });

  test("a valid picture takes the pool and kind of the chosen candidates; text is trimmed", () => {
    expect(checkPicture(DRAW, S17, { ...WRITTEN, title: " 凤凰烤面包 " })).toEqual({
      ok: true,
      picture: {
        title: "凤凰烤面包",
        story_zh: WRITTEN.story_zh,
        subject_en: WRITTEN.subject_en,
        scene_en: null,
        character_pool: "fantasy",
        character: "phoenix",
        pairing: "bakery",
        kind: "scene",
      },
    });
    // 铺满：其余部分去掉首尾空白；空串即不需要（null）。
    const filled = (scene: string) => {
      const checked = checkPicture(DRAW, S38, { ...WRITTEN, scene_en: scene });
      return checked.ok ? checked.picture.scene_en : checked.reasons;
    };
    expect(filled(" big stars ")).toBe("big stars");
    expect(filled("")).toBeNull();
  });

  test("a pick outside the candidates, bad lengths, non-ASCII English and a bad shape are reasons", () => {
    const reasons = (output: unknown) => {
      const checked = checkPicture(DRAW, S38, output);
      return checked.ok ? [] : checked.reasons;
    };
    const FILLED = { ...WRITTEN, scene_en: "" };
    expect(reasons({ ...FILLED, character: "dragon", pairing: "Teapot" })).toEqual([
      expect.stringMatching(/^结构不合：character：/),
      expect.stringMatching(/^结构不合：pairing：/),
    ]);
    expect(
      reasons({
        ...FILLED,
        title: "",
        story_zh: "长".repeat(101),
        subject_en: "x".repeat(SUBJECT_MAX + 1),
        scene_en: "y".repeat(SCENE_MAX + 1),
      }),
    ).toEqual([
      "名称 0 字，须 1–20 字",
      "小故事 101 字，须 1–100 字",
      `英文描述 ${SUBJECT_MAX + 1} 个字符，须 1–${SUBJECT_MAX} 个`,
      `英文其余部分 ${SCENE_MAX + 1} 个字符，须 ≤ ${SCENE_MAX} 个`,
    ]);
    expect(reasons({ ...FILLED, subject_en: "一只凤凰", scene_en: "星星" })).toEqual([
      "英文描述只能用英文字符（可读性评审只认英文）",
      "英文其余部分只能用英文字符",
    ]);
    // 铺满时缺其余部分是结构不合（模型必须表态，空串表示不需要）；透明留空时多写一项也是。
    expect(reasons(WRITTEN)).toEqual([expect.stringMatching(/^结构不合：/)]);
    const transparent = checkPicture(DRAW, S17, FILLED);
    expect(transparent.ok ? [] : transparent.reasons).toEqual([expect.stringMatching(/^结构不合：/)]);
    expect(reasons({ title: "x" })).toEqual(expect.arrayContaining([expect.stringMatching(/^结构不合：character/)]));
  });
});

describe("final prompt", () => {
  test("the palette goes out by English name, one per palette key, in palette order", () => {
    expect(Object.keys(PALETTE_NAMES)).toEqual(PALETTE.map((c) => c.key));
    expect(new Set(PROMPT_PALETTE.map((c) => c.name)).size).toBe(25);
    expect(PROMPT_PALETTE[0]).toEqual({ name: "black", hex: "#1c1c22" });
  });

  test.each(ART_SIZES.map((s) => s.key))(
    "%s: deterministic; the first 'N colors' is P even when the subject names a count",
    (key) => {
      const size = artSizeByKey(key);
      const prompt = assemblePrompt(size, size.colors.min, "a cat in 3 colors", "dots", []);
      expect(assemblePrompt(size, size.colors.min, "a cat in 3 colors", "dots", [])).toBe(prompt);
      expect(firstColors(prompt)).toBe(size.colors.min);
      for (const c of PROMPT_PALETTE) expect(prompt).toContain(`${c.name} ${c.hex}`);
      expect(prompt).toMatch(
        /no dithering, no single-pixel noise, no texture inside shapes, no gradients, no soft shading\.$/,
      );
    },
  );

  test("the program writes only facts: the W×H grid, transparent or filled, colors; the model's text goes in as written", () => {
    const subject = assemblePrompt(S17, 4, "a red ladybug.", null, []);
    expect(subject).toMatch(/^17x18 pixel art: the whole picture is a grid of exactly 17 columns by 18 rows/);
    expect(subject).toContain("on a fully transparent background");
    expect(subject).toContain("Use exactly 4 distinct colors for the subject");
    expect(subject).toContain("Subject: a red ladybug.\n");
    // 透明留空没有其余部分，即使传了也不写。
    expect(assemblePrompt(S17, 4, "a red ladybug", "stars", [])).toBe(subject);
    const scene = assemblePrompt(S38, 12, "a frog singing into a microphone", "big stars and hearts on navy", []);
    expect(scene).toMatch(/^38x52 pixel art: .* exactly 38 columns by 52 rows/);
    // 铺满也只画前景（主体与贴着它的场景元素一组），透明背景，空格由程序补纹路（R63）。
    expect(scene).toContain("form one compact group, centered on a fully transparent background");
    expect(scene).toContain("Use exactly 12 distinct colors for the group");
    expect(scene).toContain(
      "Subject: a frog singing into a microphone.\nAround the subject: big stars and hearts on navy.\n",
    );
    expect(assemblePrompt(S38, 12, "a frog", null, [])).not.toContain("Around the subject");
    // 不再由程序写构图与内容判断（R61）。
    for (const p of [subject, scene]) expect(p).not.toMatch(/blocks across|70-80%|without any prop|hues/);
  });

  test("banned phrases end the prompt in order", () => {
    expect(assemblePrompt(S38, 12, "a fox", null, ["people", "text, letters or numbers"])).toMatch(
      /no soft shading, no people, no text, letters or numbers\.$/,
    );
  });

  test("the longest subject and rest with every ban stays within the limit", () => {
    for (const size of ART_SIZES)
      expect(
        assemblePrompt(
          size,
          size.colors.max,
          "x".repeat(SUBJECT_MAX),
          "y".repeat(SCENE_MAX),
          VOCAB.promptBans.map((b) => b.en),
        ).length,
      ).toBeLessThanOrEqual(FINAL_PROMPT_MAX);
  });
});

describe("prompt colors P (R43)", () => {
  test("a given count is used; otherwise the seed draws one inside the size's range, the same for the same seed", () => {
    expect(promptColors(S38, 7, 1)).toBe(7);
    for (const size of [S17, S38]) {
      // 留空即颜色区间；铺满时 P 只管前景，区间各减 2（纹路另占色，B2-0005 §3.6）。
      const range = promptColorRange(size);
      expect(range).toEqual(
        size.composition === "SUBJECT"
          ? size.colors
          : { min: Math.max(2, size.colors.min - 2), max: size.colors.max - 2 },
      );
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
  test("a hand-written picture gives title and subject together, and then no pools; colors stay in the size's range", () => {
    expect(ArtGenerateParams.safeParse({ size: "s17x18", title: "雪人" }).success).toBe(false);
    expect(
      ArtGenerateParams.safeParse({
        size: "s17x18",
        title: "雪人",
        subject_en: "a snowman",
        character_pools: ["animal"],
      }).success,
    ).toBe(false);
    expect(
      ArtGenerateParams.safeParse({ size: "s17x18", title: "雪人", subject_en: "a snowman", seed: 1 }).success,
    ).toBe(true);
    expect(ArtGenerateParams.safeParse({ size: "s17x18", colors: S17.colors.max }).success).toBe(true);
    expect(ArtGenerateParams.safeParse({ size: "s17x18", colors: S17.colors.max + 1 }).success).toBe(false);
    expect(ArtGenerateParams.safeParse({ size: "s17x18", subject_en: "一个雪人", title: "雪人" }).success).toBe(false);
    expect(ArtGenerateParams.safeParse({ size: "s17x18", character_pools: ["fantasy", "fantasy"] }).success).toBe(
      false,
    );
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
});

describe("art_generate: draw → write → prompt → buy", () => {
  const writeOk = (params: { readonly messages?: unknown }): ChildOutcome => ({
    state: "SUCCEEDED",
    job_id: "w",
    result: textsResult(writtenPictureFor(params)),
  });
  const run = (write: (params: { readonly messages?: unknown }) => ChildOutcome, seed = 5) =>
    runOrchestrated(
      artGenerate,
      { size: "s17x18", seed, candidates: 1, readability: false },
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
    const message = writeMessageOf(submitted[0]?.params as { messages?: unknown });
    const draw = drawChoices(VOCAB.characterPools, VOCAB.pairingPools, 5);
    expect(message.characters.map((c) => c.character)).toEqual(draw?.characters.map((c) => c.word));
    const character = draw?.characters[0];
    const pairing = draw?.pairings[0];
    const subject = `a ${character?.word} with a ${pairing?.word}`;
    expect((submitted[1]?.params as { prompt?: string } | undefined)?.prompt).toBe(
      assemblePrompt(S17, promptColors(S17, undefined, 5), subject, null, VOCAB.bans),
    );
    expect(output.items[0]?.attributes).toMatchObject({
      title: "茶壶小船",
      story_zh: "小狐狸把茶壶当船划。",
      subject_en: subject,
      character_pool: character?.pool,
      character: character?.word,
      pairing: pairing?.word,
      pairing_kind: pairing?.kind,
      prompt_version: PROMPT_VERSION,
      vocab_version: VOCAB.version,
      text_model: "fake-schema",
      image_model: "fake-flat",
    });
    const report = JSON.parse(new TextDecoder().decode(output.items[0]?.report?.bytes)) as ReportDocument;
    const titles = report.blocks.flatMap((b) => (b.kind === "SECTION" ? [b] : []));
    expect(titles.find((s) => s.title === "① 抽签")?.summary).toBe(
      `种子 5；选中 ${character?.word} + ${pairing?.word}（${pairing?.kind === "scene" ? "场景" : "道具"}）`,
    );
    expect(titles.find((s) => s.title === "② 写画面")?.summary).toMatch(
      /^fake-schema，推理 low，输入 500 \/ 输出 300 token$/,
    );
  });

  test("a filled picture: the facts and the brief go to the model; its rest goes into the prompt and onto the artwork", async () => {
    const { output, submitted } = await runOrchestrated(
      artGenerate,
      { size: "s38x52", seed: 5, candidates: 1, readability: false, brief: "冬天下雪" },
      {
        evidence: [evidence("ev-1", sectors(["j", "u", "o", "q"].map(rgbOf)))],
        children: (call) =>
          call.callKey === "write" ? writeOk(call.params as { messages?: unknown }) : succeeded("1"),
      },
    );
    expect(writeMessageOf(submitted[0]?.params as { messages?: unknown })).toMatchObject({
      grid: "38x52",
      background: "filled",
      colors: promptColors(S38, undefined, 5),
      request: "冬天下雪",
    });
    expect((submitted[1]?.params as { prompt?: string } | undefined)?.prompt).toContain(
      "Around the subject: big yellow stars on dark blue.",
    );
    expect(output.items[0]?.attributes).toMatchObject({
      brief: "冬天下雪",
      scene_en: "big yellow stars on dark blue",
    });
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
      result: textsResult({ ...writtenPictureFor(params), character: "dragon-not-drawn" }),
    });
    await expect(run(bad)).rejects.toMatchObject({
      code: "BEAD_BUS2_WRITE_INVALID",
      detail: expect.stringMatching(/^结构不合：character：/),
    });
  });
});
