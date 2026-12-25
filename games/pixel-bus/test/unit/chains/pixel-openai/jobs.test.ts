// 整张出图链路的编排（B2-0017 §1、§4）：harness + 假供应商。一个种子一张图：一个美术设计子 Job（键 design）与一个可选的 `images.generate`
// 子 Job（键 image）（设计的主体与背景、画布网格写进提示词）、步骤 draw / prompt / restore、成功落件（链路属性、卡、保真分、报告）、
// 失败码（美术设计失败 / 不合格 / 生图失败 / 花费不明 / 还原不了）、给定设计不调文本模型、重放、同输入同输出。
// 提示词与子 Job 参数的用例让图片子 Job 失败（`settleOrchestrated`），不跑还原与评估；要落件的用例用最小的 24×28 小图（格宽 4 像素），
// 默认的 38×52 整图（380×520）落件、重放与逐字节一致放在 integration `pixel-openai-full-size`。
import { type ReportDocument, reportProblems } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import { attributeIssuesOf } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { artwork } from "../../../../module.ts";
import { artPixelOpenai, PIXEL_OPENAI } from "../../../../src/server/art/chains/pixel-openai/pixel-art.ts";

import { CARDS } from "../../../../src/server/card/index.ts";
import { evidence, failed, runOrchestrated, settleOrchestrated, succeeded } from "../../support/jobs.ts";
import { conceptOk, designOk, PIXEL_CONCEPT, PIXEL_DESIGN } from "../../support/plans.ts";
import { pixelArtGrid, renderFakeAi } from "./render.ts";

const AI_LIKE = { scale: 4, jitter: 0.15, blur: 1, shift: 6, noise: 4, seed: 5n } as const;
/** 最小的合法尺寸 24×28、格宽 4 像素的小图：落件用例的整条链路约 150 ms。 */
const SMALL = "s24x28";
const scene = () => encodePng(renderFakeAi(pixelArtGrid(24, 28, 21n), AI_LIKE).image);
const reportOf = (bytes: Uint8Array | undefined) =>
  JSON.parse(new TextDecoder().decode(bytes ?? new Uint8Array())) as ReportDocument;

type Children = NonNullable<NonNullable<Parameters<typeof runOrchestrated>[2]>["children"]>;
/** 默认美术设计成功；用例可覆盖。 */
const runPixel = (children: Children, evidences: ReturnType<typeof evidence>[], params: Record<string, unknown> = {}) =>
  runOrchestrated(
    artPixelOpenai,
    {
      seed: 7,
      size: SMALL,
      ...(params.design || params.evidence || params.creative_card ? {} : { brief: { subject: "fox" } }),
      ...params,
    },
    { evidence: evidences, children: { concept: conceptOk(), design: designOk(), ...children } },
  );
/** 只看提交的请求：图片子 Job 失败，Job 在还原之前结束。 */
const askOnly = (params: Record<string, unknown> = {}) =>
  settleOrchestrated(
    artPixelOpenai,
    {
      seed: 7,
      ...(params.design || params.evidence || params.creative_card ? {} : { brief: { subject: "fox" } }),
      ...params,
    },
    { evidence: [], children: { concept: conceptOk(), design: designOk(), image: failed("PROVIDER_ERROR") } },
  );
const bytesOf = (output: Awaited<ReturnType<typeof runPixel>>["output"]) =>
  Buffer.from(output.items[0]?.content.bytes ?? []);

describe("art_pixel_openai", () => {
  test("documented scenes match the child calls and checkpoints of the actual Job", async () => {
    const examples = artPixelOpenai.examples ?? [];
    expect(examples.length).toBeGreaterThanOrEqual(2);
    for (const example of examples) {
      const { submitted, steps } = await runPixel({ image: succeeded("1") }, [evidence("ev-1", scene())], {
        ...example.params,
        size: SMALL,
      });
      const [draw, prompt, restore] = steps;
      const sequence = [
        `step:${draw}`,
        ...submitted
          .filter((c) => c.type === "texts.generate")
          .slice(0, 1)
          .map((c) => `child:${c.type}`),
        `step:${prompt}`,
        ...submitted.filter((c) => c.callKey === "image").map((c) => `child:${c.type}`),
        `step:${restore}`,
        ...submitted.filter((c) => c.callKey === "readability").map((c) => `child:${c.type}`),
      ];
      expect(example.diagram?.edges).toEqual(sequence.slice(1).map((target, i) => ({ source: sequence[i], target })));
    }
  });
  test("one design child then one image child; the prompt carries the design, the colors and the canvas grid", async () => {
    const { submitted, error } = await askOnly();
    expect(error).toMatchObject({ code: "PIXEL_BUS_NO_CANDIDATE" });
    expect(submitted.map((c) => [c.callKey, c.type, c.required])).toEqual([
      ["concept", "texts.generate", false],
      ["design", "texts.generate", false],
      ["image", "images.generate", false],
    ]);
    expect(submitted[0]?.params).toMatchObject({ output: { kind: "JSON", name: "creative_card" } });
    expect(submitted[1]?.params).toMatchObject({ output: { kind: "JSON", name: "bead_design_pixel" } });
    expect(submitted.find((c) => c.callKey === "image")?.params).toEqual({
      prompt: expect.stringMatching(
        /^Very low-resolution pixel art for a bead puzzle game[\s\S]*logical grid of 38 columns by 57 rows/,
      ),
      size: "1024x1536",
      quality: "low",
      background: "opaque",
    });
    // 提示词填进设计的主体与背景；没填颜色数时写进按种子抽到的颜色数。
    const prompt =
      (submitted.find((c) => c.callKey === "image")?.params as { prompt: string } | undefined)?.prompt ?? "";
    expect(prompt).toContain(PIXEL_DESIGN.subject);
    expect(prompt).toContain(PIXEL_DESIGN.background);
    expect(prompt).toMatch(/about (\d+) flat colors as a complexity budget/);
  });

  test("the restored grid lands as one artwork with its card, the readability review and the report", async () => {
    const { output, submitted, steps } = await runPixel({ image: succeeded("1") }, [evidence("ev-1", scene())]);
    expect(submitted.map((c) => [c.callKey, c.type, c.required])).toEqual([
      ["concept", "texts.generate", false],
      ["design", "texts.generate", false],
      ["image", "images.generate", false],
      ["readability", "images.match", false],
    ]);
    // 可读性评审：按设计中的实际识别主体判断，排在标签第一条；假匹配器把它排第 1，即认得出。
    const labels =
      (submitted.find((c) => c.callKey === "readability")?.params as { labels: string[] } | undefined)?.labels ?? [];
    expect(labels[0]).toBe(`pixel art of ${PIXEL_DESIGN.focus}`);
    expect(output.items[0]?.attributes.readable).toBe("READABLE");
    expect(steps).toEqual(["draw", "prompt", "restore"]);
    expect(output.items).toHaveLength(1);
    const item = output.items[0];
    expect(item?.attributes).toMatchObject({
      chain: "art_pixel_openai",
      chain_version: PIXEL_OPENAI.version,
      source_kind: "generated",
      vocab_version: CARDS.version,
      title: PIXEL_DESIGN.title,
      card: PIXEL_CONCEPT.summary_zh,
    });
    // 批量按偏好排名读的属性：落件时必须有（picture_loss、fidelity）。
    expect(typeof item?.attributes.picture_loss).toBe("number");
    expect(typeof item?.attributes.fidelity).toBe("number");
    expect(item?.attributes.fidelity).toBeGreaterThan(0.8);
    expect(attributeIssuesOf(artwork, item?.attributes ?? {})).toEqual([]);
    expect(artwork.validate_content?.(item?.content.bytes ?? new Uint8Array(), item?.attributes ?? {})).toEqual([]);
    expect(reportProblems(item?.report?.bytes ?? new Uint8Array())).toEqual([]);
    // 报告（ADR-0023 §2）：结论在前（含可读性一行），步骤按链路顺序编号，生效配置在最后。
    const blocks = reportOf(item?.report?.bytes).blocks;
    const conclusion = blocks[0];
    expect(conclusion).toMatchObject({ kind: "TABLE", title: "结论" });
    expect(conclusion?.kind === "TABLE" ? conclusion.rows.map((r) => r.item) : []).toEqual(
      expect.arrayContaining(["准入", "保真分", "可读性"]),
    );
    expect(blocks.flatMap((b) => (b.kind === "SECTION" && b.collapsed === true ? [b.title] : []))).toEqual([
      "① 创意与美术设计",
      "② 生图",
      "③ 还原",
      "④ 评估",
      "⑤ 可读性评审",
      "生效配置",
    ]);
  });

  test("creative input is reproducible and each seed is recorded in the artwork report", async () => {
    const a = await runPixel({ image: succeeded("1") }, [evidence("ev-1", scene())]);
    const b = await runPixel({ image: succeeded("1") }, [evidence("ev-1", scene())], { seed: 8 });
    expect(a.submitted[0]?.params.output).toMatchObject({ name: "creative_card" });
    for (const [run, seed] of [
      [a, 7],
      [b, 8],
    ] as const) {
      const report = reportOf(run.output.items[0]?.report?.bytes)
        .blocks.flatMap((block) =>
          block.kind === "SECTION" ? block.blocks.flatMap((part) => (part.kind === "LIST" ? part.entries : [])) : [],
        )
        .join("\n");
      expect(report).toContain(`抽取种子 ${seed}`);
    }
  });

  test("image purchase failure is PIXEL_BUS_NO_CANDIDATE; unknown spending or a halted purchase is IMAGE_PURCHASE_HALTED", async () => {
    await expect(runPixel({ image: failed("PROVIDER_ERROR") }, [])).rejects.toMatchObject({
      code: "PIXEL_BUS_NO_CANDIDATE",
      detail: expect.stringContaining("PROVIDER_ERROR"),
    });
    for (const code of ["COST_UNKNOWN", "IMAGE_PURCHASE_HALTED"])
      await expect(runPixel({ image: failed(code) }, [])).rejects.toMatchObject({ code: "IMAGE_PURCHASE_HALTED" });
  });

  test("an unreadable image is not admitted and names the reason", async () => {
    await expect(
      runPixel({ image: succeeded("1") }, [evidence("ev-1", new Uint8Array([1, 2, 3]))]),
    ).rejects.toMatchObject({
      code: "PIXEL_BUS_ARTWORK_NOT_ADMITTED",
      detail: expect.stringContaining("图片无法读取"),
    });
  });

  test("a creative subject omitted from the illustration blocks image purchase", async () => {
    const { error, submitted } = await settleOrchestrated(
      artPixelOpenai,
      { seed: 7, brief: { subject: "sea serpent" } },
      { children: { concept: conceptOk("sea serpent"), design: designOk() } },
    );
    expect(error).toMatchObject({ code: "PIXEL_BUS_WRITE_INVALID", detail: expect.stringContaining("subject") });
    expect(submitted.map((c) => c.callKey)).toEqual(["concept", "design"]);
  });

  test("a given subject reaches both text stages and quality reaches image generation", async () => {
    const { submitted } = await askOnly({ brief: { subject: "fox" }, quality: "medium" });
    const designCall = submitted.find((c) => c.callKey === "design");
    if (!designCall) throw Error("Art direction call is required");
    const messages = designCall.params.messages as { content: string }[];
    expect(messages.map((m) => m.content).join("\n")).toContain('"subject":"fox"');
    expect(submitted.find((c) => c.callKey === "image")?.params).toMatchObject({ quality: "medium" });
  });

  test("a hand-written design skips the text model, shows in the prompt and the title, and leaves the card out", async () => {
    const design = { ...PIXEL_DESIGN, title: "海蛇", subject: "a happy panda", focus: "a happy panda" };
    const given = await runPixel({ image: succeeded("1") }, [evidence("ev-1", scene())], { design });
    expect(given.submitted.map((c) => c.callKey)).toEqual(["image", "readability"]);
    expect((given.submitted[0]?.params as { prompt: string } | undefined)?.prompt).toContain("a happy panda");
    expect(given.output.items[0]?.attributes).toMatchObject({ title: "海蛇" });
    expect(given.output.items[0]?.attributes).not.toHaveProperty("card");
    const replay = await runPixel({}, [evidence("ev-1", scene())], { evidence: "ev-1", design });
    expect(replay.output.items[0]?.attributes).not.toHaveProperty("card");
    for (const job of [given, replay])
      expect(
        (job.submitted.find((c) => c.callKey === "readability")?.params as { labels: string[] } | undefined)?.labels[0],
      ).toBe("pixel art of a happy panda");
  });

  test("a failed readability review lands the artwork anyway, unmeasured and without the attribute", async () => {
    const run = await runPixel({ image: succeeded("1"), readability: failed("MATCH_MODEL_MISSING") }, [
      evidence("ev-1", scene()),
    ]);
    expect(run.output.items).toHaveLength(1);
    expect(run.output.items[0]?.attributes).not.toHaveProperty("readable");
    expect(new TextDecoder().decode(run.output.items[0]?.report?.bytes)).toContain("MATCH_MODEL_MISSING");
  });

  test("an unusable given design is PIXEL_BUS_WRITE_INVALID and nothing is bought", async () => {
    // 手填美术设计不过内容规则（主体里有中文）：同样不买图。
    const bad = runOrchestrated(
      artPixelOpenai,
      { seed: 7, design: { ...PIXEL_DESIGN, subject: "猫" } },
      { evidence: [], children: {} },
    );
    await expect(bad).rejects.toMatchObject({ code: "PIXEL_BUS_WRITE_INVALID" });
  });

  test("a failed design child is PIXEL_BUS_WRITE_FAILED and no image is bought", async () => {
    const run = runPixel({ design: failed("TEXT_PROVIDER_UNAVAILABLE") }, []);
    await expect(run).rejects.toMatchObject({
      code: "PIXEL_BUS_WRITE_FAILED",
      detail: expect.stringContaining("TEXT_PROVIDER_UNAVAILABLE"),
    });
  });

  test("an unusable design is PIXEL_BUS_WRITE_INVALID naming the field, and no image is bought", async () => {
    for (const bad of [{ ...PIXEL_DESIGN, subject: "猫" }, { title: "x" }]) {
      let calls: string[] = [];
      const run = runOrchestrated(
        artPixelOpenai,
        { seed: 7, brief: { subject: "fox" } },
        {
          evidence: [],
          children: (call) => {
            calls = [...calls, call.callKey];
            return call.callKey === "concept" ? conceptOk() : designOk(bad);
          },
        },
      );
      await expect(run).rejects.toMatchObject({
        code: "PIXEL_BUS_WRITE_INVALID",
        detail: expect.stringContaining("设计不合格"),
      });
      expect(calls).toEqual(["concept", "design"]);
    }
  });

  test("replay: a bought image alone buys nothing, writes no design and lands the same artwork for free", async () => {
    const bought = await runPixel({ image: succeeded("1") }, [evidence("ev-1", scene())]);
    const replay = await runPixel({}, [evidence("ev-1", scene())], { evidence: "ev-1" });
    // 无设计依据时不猜题材。
    expect(replay.submitted).toEqual([]);
    expect(replay.steps).toEqual(["draw", "prompt", "restore"]);
    expect(replay.output.items[0]?.attributes).not.toHaveProperty("card");
    expect(replay.output.items[0]?.attributes).not.toHaveProperty("readable");
    expect(replay.output.items[0]?.attributes.title).toMatch(/^原图回放/);
    expect(bytesOf(replay.output)).toEqual(bytesOf(bought.output));
    expect(new TextDecoder().decode(replay.output.items[0]?.report?.bytes)).toContain("已买原图（重放）");
    expect(replay.output.items[0]?.attributes.fidelity).toBeGreaterThan(0.8);
  });

  test("replay with the original design is byte for byte the bought artwork, still free", async () => {
    const bought = await runPixel({ image: succeeded("1") }, [evidence("ev-1", scene())]);
    const replay = await runPixel({}, [evidence("ev-1", scene())], {
      evidence: "ev-1",
      design: PIXEL_DESIGN,
    });
    expect(replay.submitted.map((c) => c.type)).toEqual(["images.match"]);
    expect(bytesOf(replay.output)).toEqual(bytesOf(bought.output));
    const { card, ...rest } = bought.output.items[0]?.attributes ?? {};
    expect(card).toBeTruthy();
    expect(replay.output.items[0]?.attributes).toEqual(rest);
  });

  test("replay of an image that is gone fails loudly instead of buying", async () => {
    await expect(runPixel({}, [], { evidence: "ev-missing" })).rejects.toThrow();
  });

  test("same evidence and seed, same artwork", async () => {
    const run = () => runPixel({ image: succeeded("1") }, [evidence("ev-1", scene())]);
    const [a, b] = [await run(), await run()];
    expect(bytesOf(a.output)).toEqual(bytesOf(b.output));
  });

  test("a single-image request rejects unknown fields before production", async () => {
    await expect(runPixel({}, [], { unknown_field: true })).rejects.toThrow(/Unrecognized key/);
  });
});
