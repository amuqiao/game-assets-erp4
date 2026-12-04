// 提示词策略（B2-0005 §3.3–§3.5、§3.11，RS-15）：策略输入（P 按 R43、构图按尺寸、物体数表）；计划 schema（五尺寸，
// OpenAI strict 的要求）；V1–V7 每条的合格与不合格样例；拼装（确定性、长度上限、第一处「N colors」= P、画法与点缀、
// 负面约束句固定）；扩写请求（两个策略只差 system prompt 与构思一步、修正轮带原因）；以及 `art_generate` 的扩写编排：
// 构思 → 扩写 → 生图 → 落件、`expand_1` 不合格 → `expand_2`、两轮都不合格不买图、构思或扩写失败不买图。
import type { ChildOutcome, ReportDocument } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { artGenerate } from "../../module.ts";
import {
  ACCENT_COUNTS,
  ART_SIZES,
  accentLimit,
  artSizeByKey,
  assemble,
  EXPAND_VERSION,
  FINAL_PROMPT_MAX,
  LAYERS,
  NO_SETTING,
  OBJECT_COUNTS,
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
import { textsResult, textsTextResult, validPlan } from "./support/plans.ts";

const contrast = PROMPT_STRATEGIES.llm_layered_contrast;
const director = PROMPT_STRATEGIES.llm_art_director;
const THEME = {
  title: "海边灯塔",
  subject_en: "a red and white lighthouse on rocks by the sea",
  kind: "scene",
} as const;
// 默认不带禁令：禁令的状态由用户裁定、随时会改，涉及禁令的用例自己注入。
const inputOf = (key: string): PromptInput => planInput(THEME, artSizeByKey(key), NO_SETTING, []);
const S17 = inputOf("s17x18");
const S38 = inputOf("s38x52");

const reasonsOf = (input: PromptInput, output: unknown) => {
  const built = contrast.build(input, output);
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
const userOf = (params: { readonly messages?: unknown } | undefined) =>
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
    expect(S17.theme).toEqual(THEME);
    expect(S17.setting).toEqual({ time_of_day: null, season: null, mood: null });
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

  test("a scene has a backdrop and a foreground and exactly P planned colors; a subject only the foreground with one subject", () => {
    const scene = planJsonSchema(S38) as { properties: Record<string, Record<string, unknown>> };
    expect(Object.keys((scene.properties.layers as { properties: object }).properties)).toEqual([
      "background",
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

describe("V1–V7", () => {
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
    const noBackground = withPlan(S38, (p) => ({
      ...p,
      color_plan: p.color_plan.map((c) => (c.layer === "background" ? { ...c, layer: "foreground" as const } : c)),
    }));
    expect(reasonsOf(S38, noBackground)).toEqual(expect.arrayContaining(["V3 配色计划里 background 层没有颜色"]));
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
    expect(prompt).toContain(
      `foreground object 1 (center, large, overlapping Background Object 1: ${front(dangling).look})`,
    );
    expect(/^Layers, back to front: .*$/m.exec(prompt)?.[0]).not.toMatch(/\bsky\b|\bmoon\b/);
  });
});

describe("V7", () => {
  test("look and accents: non-empty and printable ASCII, any length; no banned words (user 2026-12-04, 12-05)", () => {
    const plan = validPlan(S38);
    const first = front(plan);
    const changed: ScenePlan = {
      ...plan,
      layers: { ...plan.layers, foreground: [{ ...first, look: " " }] },
      accents: ["x".repeat(300), "灯光"],
    };
    expect(reasonsOf(S38, changed)).toEqual([
      `V7 物体「${first.name}」的 look 是空的`,
      "V7 accents[1] 只能含可打印 ASCII 字符",
    ]);
  });

  test("look and accents are required by the schema", () => {
    const { accents: _a, ...noAccents } = validPlan(S38);
    expect(reasonsOf(S38, noAccents)).toEqual([expect.stringMatching(/^结构不合：accents/)]);
    expect(planJsonSchema(S38)).toMatchObject({ required: expect.arrayContaining(["accents"]) });
  });
});

describe("theme kind and setting", () => {
  const dusk = planInput(THEME, artSizeByKey("s24x28"), { time_of_day: "dusk", season: null, mood: "cozy" }, []);
  test("the user message carries the theme kind and only the chosen setting, in English", () => {
    expect(userOf(contrast.expansion(dusk, null, null))).toMatchObject({
      theme: { kind: "scene" },
      setting: { time_of_day: "at dusk", mood: "cozy mood" },
    });
    expect(userOf(contrast.expansion(dusk, null, null)).setting).not.toHaveProperty("season");
    expect(userOf(contrast.expansion(inputOf("s24x28"), null, null))).not.toHaveProperty("setting");
  });

  test("the final prompt states the setting right after the theme line, only when one is chosen", () => {
    const prompt = assemble(dusk, validPlan(dusk)).split("\n");
    expect(prompt[prompt.findIndex((l) => l.startsWith("Theme, which")) + 1]).toBe("Setting: at dusk, cozy mood.");
    const plain = inputOf("s24x28");
    expect(assemble(plain, validPlan(plain))).not.toContain("Setting:");
  });

  test("the system prompts allow animal faces; with no banned prompt ban there is no Never line anywhere", () => {
    for (const request of [
      contrast.expansion(dusk, null, null),
      director.expansion(dusk, null, "brief"),
      director.brief?.(dusk),
    ]) {
      const system = request?.messages[0]?.content ?? "";
      expect(system).toContain("Animals may have simple eyes");
      expect(system).not.toContain("Never");
    }
    expect(assemble(dusk, validPlan(dusk))).toMatch(/no gradients, no soft shading\.$/);
  });

  test("banned prompt phrases go into every system prompt and the end of the final prompt, in order", () => {
    const banned = planInput(THEME, artSizeByKey("s24x28"), NO_SETTING, ["people", "text, letters or numbers"]);
    for (const request of [
      contrast.expansion(banned, null, null),
      director.expansion(banned, null, "brief"),
      director.brief?.(banned),
    ])
      expect(request?.messages[0]?.content).toContain("Never include people; text, letters or numbers.");
    expect(assemble(banned, validPlan(banned))).toMatch(/no soft shading, no people, no text, letters or numbers\.$/);
  });
});

describe("assembly", () => {
  test.each(ART_SIZES.map((s) => s.key))(
    "%s: deterministic, within the limit, the first 'N colors' is P, looks and accents present, hard rules present",
    (key) => {
      const input = inputOf(key);
      const plan = validPlan(input);
      const prompt = assemble(input, plan);
      expect(assemble(input, plan)).toBe(prompt);
      expect(prompt.length).toBeLessThanOrEqual(FINAL_PROMPT_MAX);
      expect(/\b(\d{1,3})\s+(?:distinct\s+)?colou?rs?\b/i.exec(prompt)?.[1]).toBe(String(input.colors));
      expect(prompt).toContain(`${input.size.width}x${input.size.height} bead grid`);
      expect(prompt).toContain(
        input.composition === "SUBJECT"
          ? "at least 3x3 blocks each"
          : "clumps of 2-3 related flat colors at least 2x2 blocks",
      );
      expect(prompt).toContain(`Scene: ${plan.scene_prompt}`);
      for (const o of Object.values(plan.layers).flatMap((objects) => objects ?? []))
        expect(prompt).toContain(`${o.name} (${o.position}, ${o.size}: ${o.look})`);
      expect(prompt).toContain(`Accents, small clusters placed on purpose: ${plan.accents.join("; ")}.`);
      for (const c of plan.color_plan)
        expect(prompt).toContain(`${c.color} ${PROMPT_PALETTE.find((p) => p.name === c.color)?.hex}`);
      expect(prompt).toMatch(/no single-block noise, no gradients, no soft shading\.$/);
      expect(contrast.build(input, plan)).toEqual({ ok: true, prompt, plan });
      expect(director.build(input, plan)).toEqual({ ok: true, prompt, plan });
    },
  );

  test("the theme goes verbatim into the final prompt (v6), even when the expansion's scene never names it", () => {
    for (const size of ART_SIZES) {
      const input = inputOf(size.key);
      const plan = { ...validPlan(input), scene_prompt: "a quiet winter village at dusk" };
      const lines = assemble(input, plan).split("\n");
      const theme =
        input.composition === "SUBJECT"
          ? `Draw only the character of this theme, alone, as a simple icon without its prop, place or action: ${THEME.subject_en}.`
          : `Theme, which must stay the recognizable main subject: ${THEME.subject_en}.`;
      expect(lines).toContain(theme);
      expect(lines.indexOf(theme)).toBeLessThan(lines.findIndex((l) => l.startsWith("Scene: ")));
    }
  });

  test("detail budget (RS-16): the accents cap follows the size, never above the largest size's; scenes ask for one main subject readable at the grid size", () => {
    for (const size of ART_SIZES) {
      const input = inputOf(size.key);
      const [, max] = ACCENT_COUNTS[size.key];
      expect(max).toBeLessThanOrEqual(ACCENT_COUNTS.s38x52[1]);
      const plan = validPlan(input);
      const over = { ...plan, accents: Array.from({ length: max + 1 }, (_, i) => `accent ${i}`) };
      expect(reasonsOf(input, over)).toEqual([expect.stringMatching(/^结构不合：accents/)]);
      const prompt = assemble(input, plan);
      if (size.composition === "SCENE")
        expect(prompt).toContain(`reads at a glance at ${size.width}x${size.height} beads`);
      else expect(prompt).not.toContain("reads at a glance");
    }
  });

  test("a single subject keeps the magenta background and says the colors are the subject's", () => {
    const prompt = assemble(S17, validPlan(S17));
    expect(prompt).toContain("plain solid magenta (#FF00FF) background");
    expect(prompt).toContain("Use exactly 4 distinct colors for the subject");
  });

  test("objects carry their position, size, what they overlap and their look; no accents leaves that line out", () => {
    const plan = withPlan(S38, (p) => ({
      ...p,
      layers: {
        ...p.layers,
        foreground: [{ ...front(p), overlaps: ["background object 1"] }],
      },
    }));
    const prompt = assemble(S38, plan);
    expect(prompt).toContain(
      `foreground: foreground object 1 (center, large, overlapping background object 1: ${front(plan).look})`,
    );
    expect(assemble(S38, { ...plan, accents: [] })).not.toContain("Accents");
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
          (objs ?? []).map((o, i) => ({ ...o, name: `${layer}-${i}`, look: "l".repeat(1_500) })),
        ]),
      ),
    }));
    expect(reasonsOf(S38, long)).toEqual([
      expect.stringMatching(new RegExp(`^拼成的提示词 \\d+ 字符，超过 ${FINAL_PROMPT_MAX}`)),
    ]);
  });
});

describe("expansion request", () => {
  test("system + user JSON, the plan schema as JSON output, effort low and no sampling knobs", () => {
    for (const strategy of [contrast, director]) {
      const request = strategy.expansion(S38, null, null);
      expect(request.messages.map((m) => m.role)).toEqual(["system", "user"]);
      expect(request.output).toEqual({ kind: "JSON", name: "bead_scene_plan", schema: planJsonSchema(S38) });
      expect(request.reasoning_effort).toBe("low");
      expect(request).not.toHaveProperty("temperature");
      expect(request).not.toHaveProperty("top_p");
    }
    expect(userOf(contrast.expansion(S38, null, null))).toEqual({
      theme: THEME,
      grid: { width: 38, height: 52, blocks: "19x26" },
      composition: "SCENE",
      colors: 20,
      objects: OBJECT_COUNTS.s38x52,
      accents: ACCENT_COUNTS.s38x52,
      palette: PROMPT_PALETTE,
    });
    expect(userOf(contrast.expansion(S17, null, null))).toMatchObject({
      grid: { blocks: "9x9" },
      objects: { foreground: [1, 1] },
    });
  });

  test("the two strategies differ only in the system prompt and the brief step", () => {
    const system = (s: typeof contrast) => s.expansion(S38, null, null).messages[0]?.content as string;
    expect(system(contrast)).toContain("Good examples");
    expect(system(contrast)).toContain("Bad examples");
    expect(system(contrast)).toContain("Why it is wrong");
    expect(system(director)).toContain("Good examples");
    expect(system(director)).toContain("Bad examples");
    expect(system(director)).toContain('"art_direction"');
    expect(system(contrast)).not.toContain('"art_direction"');
    expect(contrast.brief).toBeUndefined();
    expect(director.brief?.(S38)).toMatchObject({ output: { kind: "TEXT" }, reasoning_effort: "low" });
    expect(userOf(director.expansion(S38, null, "Sky in bands."))).toMatchObject({ art_direction: "Sky in bands." });
    expect([contrast.version, director.version]).toEqual([EXPAND_VERSION, EXPAND_VERSION]);
  });

  test("the repair round adds the reasons of the round before; the system prompt stays", () => {
    const first = contrast.expansion(S38, null, null);
    const second = contrast.expansion(S38, ["V1 重复"], null);
    expect(second.messages[0]).toEqual(first.messages[0]);
    expect(userOf(second).repair).toEqual(["V1 重复"]);
  });
});

describe("art_generate (one step: llm_layered_contrast)", () => {
  const S17_PLAN = validPlan(
    planInput({ title: "雪人", subject_en: "a snowman", kind: "object" }, artSizeByKey("s17x18")),
  );
  const ok = (output: unknown): ChildOutcome => ({ state: "SUCCEEDED", job_id: "t", result: textsResult(output) });
  const reportOf = (bytes: Uint8Array | undefined) =>
    JSON.parse(new TextDecoder().decode(bytes ?? new Uint8Array())) as ReportDocument;
  type Section = Extract<ReportDocument["blocks"][number], { kind: "SECTION" }>;
  const run = (children: Record<string, ChildOutcome>, evidences = [evidence("ev-1", snowman())]) =>
    runOrchestrated(
      artGenerate,
      { size: "s17x18", candidates: 1, prompt_strategy: "llm_layered_contrast", readability: false },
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
      assemble(planInput({ title: "雪人", subject_en: "a snowman", kind: "object" }, artSizeByKey("s17x18")), S17_PLAN),
    );
    const [item] = output.items;
    expect(item?.attributes).toMatchObject({ prompt_strategy: "llm_layered_contrast", prompt_version: EXPAND_VERSION });
    const report = reportOf(item?.report?.bytes);
    const step = (title: string) => report.blocks.find((b) => b.kind === "SECTION" && b.title === title) as Section;
    expect(step("③ 拼提示词")).toMatchObject({
      summary: `一步扩写 · 第 ${EXPAND_VERSION} 版，${prompt.length} 字符`,
      blocks: [{ kind: "LIST", entries: [prompt] }],
    });
    // 扩写：计划拆成表（一个物体一行），原样 JSON 收在下一层。
    const expansion = step("② 扩写");
    expect(expansion.summary).toMatch(
      new RegExp(`^1 轮合格；\\d+ 个物体、${S17_PLAN.accents.length} 处点缀；fake-schema$`),
    );
    const objects = LAYERS.reduce((n, layer) => n + (S17_PLAN.layers[layer]?.length ?? 0), 0);
    expect(expansion.blocks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "TABLE", title: "场景计划", rows: expect.any(Array) }),
        { kind: "LIST", title: "点缀", entries: [...S17_PLAN.accents] },
      ]),
    );
    const plan = expansion.blocks.find((b) => b.kind === "TABLE" && b.title === "场景计划");
    expect(plan?.kind === "TABLE" && plan.rows.length).toBe(objects);
    const raw = expansion.blocks.find((b) => b.kind === "SECTION") as Section;
    expect(raw).toMatchObject({ title: "扩写 JSON 原样", collapsed: true });
    // 子结果存过 jsonb，键序是 jsonb 的（先短后长）：报告里的扩写 JSON 内容相同，键序不比。
    const [json] = raw.blocks as unknown as { entries: string[] }[];
    expect(JSON.parse(json?.entries[0] ?? "null")).toEqual(S17_PLAN);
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
      expect(output.items[0]?.attributes).toMatchObject({ prompt_strategy: "llm_layered_contrast" });
    }
  });

  test("two rounds not valid → BEAD_BUS2_PROMPT_INVALID with both rounds' reasons, no image bought", async () => {
    const bad = { ...S17_PLAN, scene_prompt: "" };
    const types: string[] = [];
    await expect(
      runOrchestrated(
        artGenerate,
        { size: "s17x18", candidates: 1, prompt_strategy: "llm_layered_contrast", readability: false },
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
          { size: "s17x18", candidates: 1, prompt_strategy: "llm_layered_contrast", readability: false },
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
    const input = planInput({ title: "雪人", subject_en: "a snowman", kind: "object" }, artSizeByKey("s38x52"));
    // The snowman is a cut-out subject, which a scene refuses: the summary follows the candidates' reasons.
    await expect(
      runOrchestrated(
        artGenerate,
        { size: "s38x52", candidates: 1, prompt_strategy: "llm_layered_contrast", readability: false },
        {
          inputs: { theme: [themeInput()] },
          evidence: [evidence("ev-1", snowman())],
          children: { expand_1: ok(validPlan(input)), candidate_1: succeeded("1") },
        },
      ),
    ).rejects.toMatchObject({
      code: "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
      detail: expect.stringMatching(new RegExp(`\\n提示词：一步扩写 · 第 ${EXPAND_VERSION} 版，扩写 1 轮$`)),
    });
  });
});

describe("art_generate (two steps: llm_art_director, the default)", () => {
  const input = planInput({ title: "雪人", subject_en: "a snowman", kind: "object" }, artSizeByKey("s17x18"));
  const ok = (output: unknown): ChildOutcome => ({ state: "SUCCEEDED", job_id: "t", result: textsResult(output) });
  const briefOk = (text: string): ChildOutcome => ({ state: "SUCCEEDED", job_id: "b", result: textsTextResult(text) });
  const run = (children: Record<string, ChildOutcome>, params: Record<string, unknown> = {}) =>
    runOrchestrated(
      artGenerate,
      { size: "s17x18", candidates: 1, ...params, readability: false },
      { inputs: { theme: [themeInput()] }, evidence: [evidence("ev-1", snowman())], children },
    );

  test("the default: brief (text) → expand with the brief → buy; the brief is a report round, not an expansion", async () => {
    const brief = "A round snowman in two whites with a red scarf accent.";
    const { output, submitted } = await run({
      brief: briefOk(brief),
      expand_1: ok(validPlan(input)),
      candidate_1: succeeded("1"),
    });
    expect(submitted.map((c) => [c.callKey, c.type])).toEqual([
      ["brief", "texts.generate"],
      ["expand_1", "texts.generate"],
      ["candidate_1", "images.generate"],
    ]);
    expect(userOf(submitted[1]?.params)).toMatchObject({ art_direction: brief });
    expect(submitted[2]?.params.prompt).toBe(assemble(input, validPlan(input)));
    const [item] = output.items;
    expect(item?.attributes).toMatchObject({ prompt_strategy: "llm_art_director", prompt_version: EXPAND_VERSION });
    const report = JSON.parse(new TextDecoder().decode(item?.report?.bytes)) as ReportDocument;
    // 构思是单独的一步，不算扩写轮。
    expect(report.blocks.find((b) => b.kind === "SECTION" && b.title === "① 构思")).toMatchObject({
      summary: expect.stringMatching(/^fake-schema，推理 low/),
      blocks: [{ kind: "LIST", title: "美术指导构思", entries: [brief] }],
    });
    expect(report.blocks.find((b) => b.kind === "SECTION" && b.title === "② 扩写")).toMatchObject({
      summary: expect.stringMatching(/^1 轮合格；/),
    });
  });

  test("a brief that fails → BEAD_BUS2_PROMPT_EXPAND_FAILED, nothing expanded or bought", async () => {
    const keys: string[] = [];
    await expect(
      runOrchestrated(
        artGenerate,
        { size: "s17x18", candidates: 1, readability: false },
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

  test("two invalid rounds → BEAD_BUS2_PROMPT_INVALID listing only the expansion rounds, not the brief", async () => {
    const bad = { ...validPlan(input), scene_prompt: "" };
    await expect(run({ brief: briefOk("Plan."), expand_1: ok(bad), expand_2: ok(bad) })).rejects.toMatchObject({
      code: "BEAD_BUS2_PROMPT_INVALID",
      detail: expect.stringMatching(/^expand_1：V5[^\n]*\nexpand_2：V5[^\n]*$/),
    });
  });
});
