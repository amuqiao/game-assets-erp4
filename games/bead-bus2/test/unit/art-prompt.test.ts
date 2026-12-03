// 提示词策略（B2-0005 §3.3–§3.5、§3.11）：策略输入（P 按 R43、构图按尺寸、物体数表）；计划 schema（五尺寸，OpenAI strict 的
// 要求）；V1–V6 每条的合格与不合格样例；拼装（确定性、长度上限、第一处「N colors」= P、负面约束句固定）；扩写请求（不带
// temperature / top_p、修正轮带原因）；`template` 与搬迁前的输出逐字节一致；以及 `art_generate` 的扩写编排：扩写 →
// 生图 → 落件、`expand_1` 不合格 → `expand_2`、两轮都不合格不买图、扩写失败不买图。
import { readFileSync } from "node:fs";
import type { ChildOutcome, ReportDocument } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { artGenerate } from "../../module.ts";
import {
  ART_SIZES,
  accentLimit,
  artSizeByKey,
  assemble,
  assembleLayered,
  FINAL_PROMPT_MAX,
  LAYERED_PROMPT_MAX,
  LLM_EXPAND_VERSION,
  LLM_LAYERED_VERSION,
  LOOK_MAX,
  PALETTE_NAMES,
  PROMPT_PALETTE,
  PROMPT_STRATEGIES,
  type PromptInput,
  planInput,
  planJsonSchema,
  type ScenePlan,
} from "../../src/server/index.ts";
import { PALETTE } from "../../src/shared/palette.ts";
import { snowman } from "./support/images.ts";
import { evidence, failed, runOrchestrated, succeeded, themeInput } from "./support/jobs.ts";
import { layeredPlan, textsResult, textsTextResult, validPlan } from "./support/plans.ts";

const expand = PROMPT_STRATEGIES.llm_expand;
const expandT03 = PROMPT_STRATEGIES.llm_expand_t03;
const template = PROMPT_STRATEGIES.template;
const THEME = { title: "海边灯塔", subject_en: "a red and white lighthouse on rocks by the sea" };
const inputOf = (key: string): PromptInput => planInput(THEME, artSizeByKey(key));
const S17 = inputOf("s17x18");
const S38 = inputOf("s38x52");

const reasonsOf = (input: PromptInput, output: unknown) => {
  const built = expand.build(input, output);
  return built.ok ? [] : built.reasons;
};
const withPlan = (input: PromptInput, change: (plan: ScenePlan) => ScenePlan) => change(validPlan(input));
/** The plan with every color from index `from` on replaced by the first one. */
const repeatedFrom = (from: number) =>
  withPlan(S38, (p) => ({
    ...p,
    color_plan: p.color_plan.map((c, i) => (i >= from ? { ...c, color: p.color_plan[0]?.color as string } : c)),
  }));
/** The plan's first foreground object. */
const front = (plan: ScenePlan) => {
  const object = plan.layers.foreground?.[0];
  if (object === undefined) throw new Error("the plan has no foreground object");
  return object;
};
/** The user message (JSON) of a texts.generate child's parameters. */
const userOf = (params: Readonly<Record<string, unknown>> | undefined) =>
  JSON.parse((params?.messages as { content: string }[] | undefined)?.[1]?.content ?? "null");

describe("strategy input", () => {
  test("P is the upper end of each preset's range (R43); 17×18 is a single subject, the rest are scenes", () => {
    expect(ART_SIZES.map((s) => [s.key, planInput(THEME, s).colors, planInput(THEME, s).composition])).toEqual([
      ["s17x18", 4, "SUBJECT"],
      ["s24x28", 16, "SCENE"],
      ["s30x32", 16, "SCENE"],
      ["s38x42", 18, "SCENE"],
      ["s38x52", 20, "SCENE"],
    ]);
    expect(S17.theme).toEqual({ ...THEME, style_hint: null });
  });

  test("the palette goes out by English name, one per palette key, in palette order", () => {
    expect(Object.keys(PALETTE_NAMES)).toEqual(PALETTE.map((c) => c.key));
    expect(PROMPT_PALETTE).toHaveLength(25);
    expect(new Set(PROMPT_PALETTE.map((c) => c.name)).size).toBe(25);
    expect(PROMPT_PALETTE[0]).toEqual({ name: "black", hex: "#1c1c22" });
    expect(PROMPT_PALETTE.at(-1)).toEqual({ name: "rust", hex: "#ca6d3c" });
  });
});

describe("plan schema (strict structured output)", () => {
  /** Every object node of a JSON Schema. */
  const objects = (node: unknown): Record<string, unknown>[] => {
    if (typeof node !== "object" || node === null) return [];
    const children = Object.values(node).flatMap(objects);
    return (node as { type?: unknown }).type === "object" ? [node as Record<string, unknown>, ...children] : children;
  };

  test.each(ART_SIZES.map((s) => s.key))(
    "%s: every field required, no extra fields, no maxLength / uniqueItems",
    (key) => {
      const schema = planJsonSchema(inputOf(key));
      const text = JSON.stringify(schema);
      expect(text).not.toMatch(/"maxLength"|"uniqueItems"|"\$schema"|"pattern"/);
      expect(new TextEncoder().encode(text).length).toBeLessThan(16 * 1024);
      for (const node of objects(schema)) {
        expect(node.additionalProperties).toBe(false);
        expect([...(node.required as string[])].sort()).toEqual(Object.keys(node.properties as object).sort());
      }
    },
  );

  test("a scene has three layers and exactly P planned colors; a subject only the foreground with one subject", () => {
    const scene = planJsonSchema(S38) as { properties: Record<string, Record<string, unknown>> };
    expect(Object.keys((scene.properties.layers as { properties: object }).properties)).toEqual([
      "background",
      "midground",
      "foreground",
    ]);
    expect(scene.properties.color_plan).toMatchObject({ minItems: 20, maxItems: 20 });
    const subject = planJsonSchema(S17) as { properties: Record<string, Record<string, unknown>> };
    const layers = (subject.properties.layers as { properties: Record<string, unknown> }).properties;
    expect(Object.keys(layers)).toEqual(["foreground"]);
    expect(layers.foreground).toMatchObject({ minItems: 1, maxItems: 1 });
    expect(subject.properties.color_plan).toMatchObject({ minItems: 4, maxItems: 4 });
  });
});

describe("V1–V6", () => {
  test.each(ART_SIZES.map((s) => s.key))("%s: a valid plan passes", (key) => {
    expect(reasonsOf(inputOf(key), validPlan(inputOf(key)))).toEqual([]);
  });

  test("the shape is checked first: a missing field or an unknown color is a structural reason", () => {
    const { scene_prompt: _scene, ...missing } = validPlan(S38);
    expect(reasonsOf(S38, missing)).toEqual([expect.stringMatching(/^结构不合：scene_prompt/)]);
    const unknown = withPlan(S38, (p) => ({
      ...p,
      color_plan: [{ color: "gold", layer: "background", role: "main" }, ...p.color_plan.slice(1)],
    }));
    expect(reasonsOf(S38, unknown)).toEqual([expect.stringMatching(/^结构不合：color_plan\.0\.color/)]);
    expect(reasonsOf(S38, "not a plan")).toEqual([expect.stringMatching(/^结构不合/)]);
  });

  test("V1 repeats are deduplicated; at least the size's color floor of distinct colors", () => {
    expect(S38.size.colors.min).toBe(16);
    expect(reasonsOf(S38, repeatedFrom(16))).toEqual([]);
    expect(reasonsOf(S38, repeatedFrom(15))).toEqual(["V1 配色计划去重后 15 种颜色，少于该尺寸的下限 16 种"]);
  });

  test("V2 is not checked: an object color outside the plan passes and stays out of the prompt", () => {
    const outside = withPlan(S38, (p) => ({
      ...p,
      layers: { ...p.layers, foreground: [{ ...front(p), colors: ["rust"] }] },
    }));
    expect(reasonsOf(S38, outside)).toEqual([]);
    expect(assemble(S38, outside)).not.toContain("rust");
  });

  test("V3 a scene gives every layer a color", () => {
    const noMid = withPlan(S38, (p) => ({
      ...p,
      color_plan: p.color_plan.map((c) => (c.layer === "midground" ? { ...c, layer: "background" as const } : c)),
    }));
    expect(reasonsOf(S38, noMid)).toEqual(expect.arrayContaining(["V3 配色计划里 midground 层没有颜色"]));
  });

  test("V4 at most max(1, ⌊P/4⌋) accent colors", () => {
    expect([4, 16, 18, 20].map(accentLimit)).toEqual([1, 4, 4, 5]);
    const accents = (n: number) =>
      withPlan(S38, (p) => ({ ...p, color_plan: p.color_plan.map((c, i) => (i < n ? { ...c, role: "accent" } : c)) }));
    expect(reasonsOf(S38, accents(5))).toEqual([]);
    expect(reasonsOf(S38, accents(6))).toEqual(["V4 点缀色（accent）6 个，最多 5 个"]);
  });

  test("V5 scene prompt length and printable ASCII; no banned words (user 2026-12-04)", () => {
    const scene = (text: string) => withPlan(S38, (p) => ({ ...p, scene_prompt: text }));
    expect(reasonsOf(S38, scene(""))).toEqual(["V5 scene_prompt 0 字符，要 1–700"]);
    expect(reasonsOf(S38, scene("x".repeat(701)))).toEqual(["V5 scene_prompt 701 字符，要 1–700"]);
    expect(reasonsOf(S38, scene("一座灯塔"))).toEqual(["V5 scene_prompt 只能含可打印 ASCII 字符"]);
    expect(reasonsOf(S38, scene("Gray rock faces under a sign of rain"))).toEqual([]);
  });

  test("V6 is not checked: duplicate names and overlaps naming no object pass; assembly drops what it cannot resolve", () => {
    const duplicate = withPlan(S38, (p) => ({
      ...p,
      layers: { ...p.layers, foreground: [{ ...front(p), name: "Background Object 1" }] },
    }));
    expect(reasonsOf(S38, duplicate)).toEqual([]);
    const dangling = withPlan(S38, (p) => ({
      ...p,
      layers: {
        ...p.layers,
        foreground: [{ ...front(p), overlaps: [" Background Object 1 ", "sky", "moon"] }],
      },
    }));
    expect(reasonsOf(S38, dangling)).toEqual([]);
    const prompt = assemble(S38, dangling);
    expect(prompt).toContain("foreground object 1 (center, large, overlapping Background Object 1)");
    expect(/^Layers, back to front: .*$/m.exec(prompt)?.[0]).not.toMatch(/\bsky\b|\bmoon\b/);
  });
});

describe("assembly", () => {
  test.each(ART_SIZES.map((s) => s.key))(
    "%s: deterministic, within the limit, the first 'N colors' is P, hard rules present, banned words absent",
    (key) => {
      const input = inputOf(key);
      const plan = validPlan(input);
      const prompt = assemble(input, plan);
      expect(assemble(input, plan)).toBe(prompt);
      expect(prompt.length).toBeLessThanOrEqual(FINAL_PROMPT_MAX);
      expect(/\b(\d{1,3})\s+(?:distinct\s+)?colou?rs?\b/i.exec(prompt)?.[1]).toBe(String(input.colors));
      expect(prompt).toContain(`${input.size.width}x${input.size.height} bead grid`);
      expect(prompt).toContain("at least 3x3 blocks each");
      expect(prompt).toContain(`Scene: ${plan.scene_prompt}`);
      for (const c of plan.color_plan)
        expect(prompt).toContain(`${c.color} ${PROMPT_PALETTE.find((p) => p.name === c.color)?.hex}`);
      // Banned subjects appear only in the fixed negative clause.
      expect(prompt.replace("no text, no faces or eyes", "")).not.toMatch(
        /\b(faces?|eyes?|people|person|logos?|text)\b/i,
      );
      expect(expand.build(input, plan)).toEqual({ ok: true, prompt, plan });
    },
  );

  test("a single subject keeps the magenta background and says the colors are the subject's", () => {
    const prompt = assemble(S17, validPlan(S17));
    expect(prompt).toContain("plain solid magenta (#FF00FF) background");
    expect(prompt).toContain("Use exactly 4 distinct colors for the subject");
  });

  test("objects carry their position, size and what they overlap; the negative clause is the fixed one", () => {
    const plan = withPlan(S38, (p) => ({
      ...p,
      layers: {
        ...p.layers,
        foreground: [{ ...front(p), overlaps: ["background object 1"] }],
      },
    }));
    const prompt = assemble(S38, plan);
    expect(prompt).toContain("foreground: foreground object 1 (center, large, overlapping background object 1)");
    expect(prompt).toMatch(/no dense dots, no tiny details\.$/);
  });

  test("repeated planned colors are listed once, by first appearance, after the 'exactly P' sentence", () => {
    const prompt = assemble(S38, repeatedFrom(16));
    expect(prompt).toContain("Use exactly 20 distinct colors in total, all flat, built from these planned colors: ");
    const listed = /built from these planned colors: (.*)\.$/m.exec(prompt)?.[1]?.split(", ") ?? [];
    expect(listed).toHaveLength(16);
    expect(listed[0]).toBe(`black ${PROMPT_PALETTE[0]?.hex} for background main`);
  });

  test("too long once assembled is a reason, not a cut", () => {
    const long = withPlan(S38, (p) => ({
      ...p,
      scene_prompt: "y".repeat(700),
      layers: Object.fromEntries(
        Object.entries(p.layers).map(([layer, objs]) => [
          layer,
          (objs ?? []).map((o, i) => ({ ...o, name: `${layer}-${i}-${"n".repeat(200)}` })),
        ]),
      ),
    }));
    expect(reasonsOf(S38, long)).toEqual([expect.stringMatching(/^拼成的提示词 \d+ 字符，超过 2400/)]);
  });
});

describe("expansion request", () => {
  test("system + user JSON, the plan schema as JSON output, an effort other than none and no sampling knobs", () => {
    const request = expand.expansion(S38, null, null);
    if (request === null) throw new Error("llm_expand must expand");
    expect(request.messages.map((m) => m.role)).toEqual(["system", "user"]);
    expect(request.output).toEqual({ kind: "JSON", name: "bead_scene_plan", schema: planJsonSchema(S38) });
    // gpt-6-luna refuses temperature / top_p unless effort is none (ADR-0019 §11): neither is sent.
    expect(request).not.toHaveProperty("temperature");
    expect(request).not.toHaveProperty("top_p");
    expect(request.reasoning_effort).not.toBe("none");
    const user = JSON.parse(request.messages[1]?.content as string);
    expect(user).toEqual({
      theme: { ...THEME, style_hint: null },
      grid: { width: 38, height: 52, blocks: "19x26" },
      composition: "SCENE",
      colors: 20,
      objects: { background: [3, 4], midground: [2, 3], foreground: [1, 3] },
      palette: PROMPT_PALETTE,
    });
    expect(JSON.parse(expand.expansion(S17, null, null)?.messages[1]?.content as string)).toMatchObject({
      grid: { blocks: "9x9" },
      objects: { foreground: [1, 1] },
    });
  });

  test("llm_expand_t03 asks the same with no reasoning and temperature 0.3", () => {
    const request = expandT03.expansion(S38, ["V1 重复"], null);
    if (request === null) throw new Error("llm_expand_t03 must expand");
    expect(request.reasoning_effort).toBe("none");
    expect(request.temperature).toBe(0.3);
    const { reasoning_effort: _e, temperature: _t, ...same } = request;
    const { reasoning_effort: _e2, ...base } = expand.expansion(S38, ["V1 重复"], null) ?? {};
    expect(same).toEqual(base);
    expect(expandT03.version).toBe(LLM_EXPAND_VERSION);
    expect(expandT03.build(S38, validPlan(S38))).toEqual(expand.build(S38, validPlan(S38)));
  });

  test("the repair round adds the reasons of the round before; the system prompt stays", () => {
    const first = expand.expansion(S38, null, null);
    const second = expand.expansion(S38, ["V1 重复"], null);
    expect(second?.messages[0]).toEqual(first?.messages[0]);
    expect(JSON.parse(second?.messages[1]?.content as string).repair).toEqual(["V1 重复"]);
  });
});

describe("template", () => {
  const golden = JSON.parse(
    readFileSync(new URL("../fixtures/prompts/template-v1.json", import.meta.url), "utf8"),
  ) as Record<string, string>;

  test("does not expand, and builds byte for byte what the template built before it moved", () => {
    expect(template.expansion(S38, null, null)).toBeNull();
    expect(Object.keys(golden)).toHaveLength(10);
    for (const size of ART_SIZES) {
      const plain = planInput({ title: "苹果", subject_en: "a red apple with one green leaf" }, size);
      const hinted = planInput(
        {
          title: "灯塔",
          subject_en: "a lighthouse on rocks by the sea",
          style_hint: "flat illustration, tall vertical composition",
        },
        size,
      );
      expect(template.build(plain, null)).toEqual({ ok: true, prompt: golden[`${size.key}|plain`], plan: null });
      expect(template.build(hinted, null)).toEqual({ ok: true, prompt: golden[`${size.key}|hint`], plan: null });
    }
  });
});

describe("art_generate with llm_expand", () => {
  const S17_PLAN = validPlan(planInput({ title: "雪人", subject_en: "a snowman" }, artSizeByKey("s17x18")));
  const ok = (output: unknown): ChildOutcome => ({ state: "SUCCEEDED", job_id: "t", result: textsResult(output) });
  const reportOf = (bytes: Uint8Array | undefined) =>
    JSON.parse(new TextDecoder().decode(bytes ?? new Uint8Array())) as ReportDocument;
  const run = (children: Record<string, ChildOutcome>, evidences = [evidence("ev-1", snowman())]) =>
    runOrchestrated(
      artGenerate,
      { size: "s17x18", candidates: 1, prompt_strategy: "llm_expand" },
      { inputs: { theme: [themeInput()] }, evidence: evidences, children },
    );

  test("expand → check and assemble → buy with that prompt → artwork with the prompt's strategy, version and report", async () => {
    const { output, submitted, steps } = await run({ expand_1: ok(S17_PLAN), candidate_1: succeeded("1") });
    expect(submitted.map((c) => [c.callKey, c.type, c.required])).toEqual([
      ["expand_1", "texts.generate", false],
      ["candidate_1", "images.generate", false],
    ]);
    expect(steps).toEqual(["plan_input", "prompt_1", "assess"]);
    const prompt = submitted[1]?.params.prompt as string;
    expect(prompt).toBe(
      assemble(planInput({ title: "雪人", subject_en: "a snowman" }, artSizeByKey("s17x18")), S17_PLAN),
    );
    const [item] = output.items;
    expect(item?.attributes).toMatchObject({ prompt_strategy: "llm_expand", prompt_version: LLM_EXPAND_VERSION });
    const section = reportOf(item?.report?.bytes).blocks.find((b) => b.kind === "SECTION" && b.title === "提示词");
    expect(section).toMatchObject({
      blocks: expect.arrayContaining([
        { kind: "METRIC", label: "策略", value: `llm_expand v${LLM_EXPAND_VERSION}` },
        { kind: "LIST", title: "expand_1 扩写 JSON", entries: [expect.any(String)] },
        { kind: "LIST", title: "最终提示词", entries: [prompt] },
      ]),
    });
    // 子结果存过 jsonb，键序是 jsonb 的（先短后长）：报告里的扩写 JSON 内容相同，键序不比。
    const expanded = (section as unknown as { blocks: { title?: string; entries?: string[] }[] }).blocks.find(
      (b) => b.title === "expand_1 扩写 JSON",
    );
    expect(JSON.parse(expanded?.entries?.[0] ?? "null")).toEqual(S17_PLAN);
  });

  test("expand_1 not valid → expand_2 with the reasons → success; unusable output counts as not valid", async () => {
    const bad = { ...S17_PLAN, scene_prompt: "" };
    for (const first of [ok(bad), failed("TEXT_OUTPUT_INVALID")]) {
      const { output, submitted, steps } = await run({
        expand_1: first,
        expand_2: ok(S17_PLAN),
        candidate_1: succeeded("1"),
      });
      expect(submitted.map((c) => c.callKey)).toEqual(["expand_1", "expand_2", "candidate_1"]);
      expect(steps).toEqual(["plan_input", "prompt_1", "prompt_2", "assess"]);
      const repair = userOf(submitted[1]?.params).repair;
      expect(repair).toEqual([
        expect.stringMatching(first.state === "SUCCEEDED" ? /^V5 scene_prompt 0 字符/ : /TEXT_OUTPUT_INVALID/),
      ]);
      expect(output.items[0]?.attributes).toMatchObject({ prompt_strategy: "llm_expand" });
    }
  });

  test("two rounds not valid → BEAD_BUS2_PROMPT_INVALID with both rounds' reasons, no image bought", async () => {
    const bad = { ...S17_PLAN, scene_prompt: "" };
    const types: string[] = [];
    await expect(
      runOrchestrated(
        artGenerate,
        { size: "s17x18", candidates: 1, prompt_strategy: "llm_expand" },
        {
          inputs: { theme: [themeInput()] },
          children: async (child) => {
            types.push(child.type);
            return child.callKey === "expand_1" ? ok(bad) : failed("TEXT_OUTPUT_INVALID");
          },
        },
      ),
    ).rejects.toMatchObject({
      code: "BEAD_BUS2_PROMPT_INVALID",
      detail: expect.stringMatching(/^expand_1：V5 scene_prompt 0 字符[^\n]*\nexpand_2：扩写输出不可用/),
    });
    expect(types).toEqual(["texts.generate", "texts.generate"]);
  });

  test("an expansion refused, unavailable or timed out → BEAD_BUS2_PROMPT_EXPAND_FAILED with its code, no image bought", async () => {
    for (const code of ["TEXT_PROVIDER_REJECTED", "TEXT_PROVIDER_UNAVAILABLE", "JOB_TIMEOUT"]) {
      const types: string[] = [];
      await expect(
        runOrchestrated(
          artGenerate,
          { size: "s17x18", candidates: 1, prompt_strategy: "llm_expand" },
          {
            inputs: { theme: [themeInput()] },
            children: async (child) => {
              types.push(child.type);
              return failed(code);
            },
          },
        ),
      ).rejects.toMatchObject({ code: "BEAD_BUS2_PROMPT_EXPAND_FAILED", detail: `expand_1 ${code}` });
      expect(types).toEqual(["texts.generate"]);
    }
  });

  test("a scene size expands with the scene schema; later failures carry a one-line prompt summary", async () => {
    const input = planInput({ title: "雪人", subject_en: "a snowman" }, artSizeByKey("s38x52"));
    // The snowman is a cut-out subject, which a scene refuses: the summary follows the candidates' reasons.
    await expect(
      runOrchestrated(
        artGenerate,
        { size: "s38x52", candidates: 1, prompt_strategy: "llm_expand" },
        {
          inputs: { theme: [themeInput()] },
          evidence: [evidence("ev-1", snowman())],
          children: { expand_1: ok(validPlan(input)), candidate_1: succeeded("1") },
        },
      ),
    ).rejects.toMatchObject({
      code: "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
      detail: expect.stringMatching(new RegExp(`\\n提示词：llm_expand v${LLM_EXPAND_VERSION}，扩写 1 轮$`)),
    });
  });
});

describe("layered strategies (RS-15)", () => {
  const layered = PROMPT_STRATEGIES.llm_layered;
  const contrast = PROMPT_STRATEGIES.llm_layered_contrast;
  const director = PROMPT_STRATEGIES.llm_art_director;
  const layeredReasons = (input: PromptInput, output: unknown) => {
    const built = layered.build(input, output);
    return built.ok ? [] : built.reasons;
  };

  test("every size builds a prompt with each object's look and the accents, within the layered length cap", () => {
    for (const size of ART_SIZES) {
      const input = planInput(THEME, size);
      const plan = layeredPlan(input);
      const built = layered.build(input, plan);
      if (!built.ok) throw new Error(built.reasons.join("; "));
      expect(built.prompt).toBe(assembleLayered(input, plan));
      expect(built.prompt.length).toBeLessThanOrEqual(LAYERED_PROMPT_MAX);
      expect(/\b(\d{1,3})\s+(?:distinct\s+)?colou?rs?\b/i.exec(built.prompt)?.[1]).toBe(String(input.colors));
      for (const o of Object.values(plan.layers).flatMap((objects) => objects ?? []))
        expect(built.prompt).toContain(`${o.name} (${o.position}, ${o.size}: ${o.look})`);
      expect(built.prompt).toContain(
        "Accents, small clusters placed on purpose: lit windows in the tower; two red buoys.",
      );
      expect(built.prompt).toContain(
        input.composition === "SUBJECT"
          ? "at least 3x3 blocks each"
          : "clumps of 2-3 related flat colors, at least 2x2 blocks",
      );
      expect(built.prompt).toMatch(
        /no single-block noise, no gradients, no soft shading, no text, no faces or eyes\.$/,
      );
    }
  });

  test("no accents leaves the accents line out", () => {
    const built = layered.build(S38, { ...layeredPlan(S38), accents: [] });
    expect(built.ok && built.prompt.includes("Accents")).toBe(false);
  });

  test("the layered plan needs look and accents; llm_expand still refuses them", () => {
    expect(layeredReasons(S38, validPlan(S38))).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^结构不合：accents/),
        expect.stringMatching(/^结构不合：layers\..*look/),
      ]),
    );
    expect(reasonsOf(S38, layeredPlan(S38))).toEqual(expect.arrayContaining([expect.stringMatching(/^结构不合：/)]));
    expect(planJsonSchema(S38, "layered")).toMatchObject({ required: expect.arrayContaining(["accents"]) });
  });

  test("V7 look and accents: non-empty, at most the cap, printable ASCII; V1–V5 still apply", () => {
    const plan = layeredPlan(S38);
    const first = front(plan);
    const changed: ScenePlan = {
      ...plan,
      layers: { ...plan.layers, foreground: [{ ...first, look: " " }] },
      accents: ["x".repeat(LOOK_MAX + 1), "灯光", "a sign with text and faces"],
      scene_prompt: "",
    };
    expect(layeredReasons(S38, changed)).toEqual([
      `V5 scene_prompt 0 字符，要 1–700`,
      `V7 物体「${first.name}」的 look 1 字符，要 1–${LOOK_MAX}`,
      `V7 accents[0] ${LOOK_MAX + 1} 字符，要 1–${LOOK_MAX}`,
      "V7 accents[1] 只能含可打印 ASCII 字符",
    ]);
  });

  test("the three strategies differ only in the system prompt and the brief step", () => {
    const system = (s: typeof layered) => s.expansion(S38, null, null)?.messages[0]?.content as string;
    expect(system(layered)).toContain("Good examples");
    expect(system(layered)).not.toContain("Bad examples");
    expect(system(contrast)).toContain("Bad examples");
    expect(system(contrast)).toContain("Why it is wrong");
    expect(system(director)).toContain('"art_direction"');
    for (const s of [layered, contrast, director]) {
      const request = s.expansion(S38, null, null);
      expect(request).toMatchObject({ output: { kind: "JSON", schema: planJsonSchema(S38, "layered") } });
      expect(request?.reasoning_effort).toBe("low");
    }
    expect(layered.brief).toBeUndefined();
    expect(contrast.brief).toBeUndefined();
    expect(director.brief?.(S38)).toMatchObject({ output: { kind: "TEXT" }, reasoning_effort: "low" });
    expect(JSON.parse(director.expansion(S38, null, "Sky in bands.")?.messages[1]?.content as string)).toMatchObject({
      art_direction: "Sky in bands.",
    });
  });
});

describe("art_generate with llm_art_director", () => {
  const input = planInput({ title: "雪人", subject_en: "a snowman" }, artSizeByKey("s17x18"));
  const ok = (output: unknown): ChildOutcome => ({ state: "SUCCEEDED", job_id: "t", result: textsResult(output) });
  const run = (children: Record<string, ChildOutcome>) =>
    runOrchestrated(
      artGenerate,
      { size: "s17x18", candidates: 1, prompt_strategy: "llm_art_director" },
      { inputs: { theme: [themeInput()] }, evidence: [evidence("ev-1", snowman())], children },
    );

  test("brief (text) → expand with the brief → buy; the brief is a report round, not counted as an expansion", async () => {
    const brief = "A round snowman in two whites with a red scarf accent.";
    const { output, submitted } = await run({
      brief: { state: "SUCCEEDED", job_id: "b", result: textsTextResult(brief) },
      expand_1: ok(layeredPlan(input)),
      candidate_1: succeeded("1"),
    });
    expect(submitted.map((c) => [c.callKey, c.type])).toEqual([
      ["brief", "texts.generate"],
      ["expand_1", "texts.generate"],
      ["candidate_1", "images.generate"],
    ]);
    expect(userOf(submitted[1]?.params)).toMatchObject({ art_direction: brief });
    expect(submitted[2]?.params.prompt).toBe(assembleLayered(input, layeredPlan(input)));
    const [item] = output.items;
    expect(item?.attributes).toMatchObject({
      prompt_strategy: "llm_art_director",
      prompt_version: LLM_LAYERED_VERSION,
    });
    const report = JSON.parse(new TextDecoder().decode(item?.report?.bytes)) as ReportDocument;
    expect(report.blocks.find((b) => b.kind === "SECTION" && b.title === "提示词")).toMatchObject({
      summary: `llm_art_director v${LLM_LAYERED_VERSION}，构思 1 次，扩写 1 轮`,
      blocks: expect.arrayContaining([{ kind: "LIST", title: "brief 构思", entries: [brief] }]),
    });
  });

  test("a brief that fails → BEAD_BUS2_PROMPT_EXPAND_FAILED, nothing expanded or bought", async () => {
    const keys: string[] = [];
    await expect(
      runOrchestrated(
        artGenerate,
        { size: "s17x18", candidates: 1, prompt_strategy: "llm_art_director" },
        {
          inputs: { theme: [themeInput()] },
          children: async (child) => {
            keys.push(child.callKey);
            return failed("TEXT_PROVIDER_UNAVAILABLE");
          },
        },
      ),
    ).rejects.toMatchObject({ code: "BEAD_BUS2_PROMPT_EXPAND_FAILED", detail: "brief TEXT_PROVIDER_UNAVAILABLE" });
    expect(keys).toEqual(["brief"]);
  });
});

describe("art_generate with llm_art_director: invalid plans", () => {
  test("two invalid rounds → BEAD_BUS2_PROMPT_INVALID listing only the expansion rounds, not the brief", async () => {
    const input = planInput({ title: "雪人", subject_en: "a snowman" }, artSizeByKey("s17x18"));
    const bad = { ...layeredPlan(input), scene_prompt: "" };
    const ok = (output: unknown): ChildOutcome => ({ state: "SUCCEEDED", job_id: "t", result: textsResult(output) });
    await expect(
      runOrchestrated(
        artGenerate,
        { size: "s17x18", candidates: 1, prompt_strategy: "llm_art_director" },
        {
          inputs: { theme: [themeInput()] },
          children: {
            brief: { state: "SUCCEEDED", job_id: "b", result: textsTextResult("Plan.") },
            expand_1: ok(bad),
            expand_2: ok(bad),
          },
        },
      ),
    ).rejects.toMatchObject({
      code: "BEAD_BUS2_PROMPT_INVALID",
      detail: expect.stringMatching(/^expand_1：V5[^\n]*\nexpand_2：V5[^\n]*$/),
    });
  });
});
