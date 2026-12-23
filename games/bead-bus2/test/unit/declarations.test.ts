// 声明层（B2-0003、0005、0006、0010、0011）：产品、Job 类型、队列、超时、曲线、阶梯、导出器与试玩器与设计一致。
import { readdirSync } from "node:fs";
import { curveRowAt, jsonSchemaOf, type ProductDeclaration } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import {
  artwork,
  beadBus2Game,
  level,
  levelBuild,
  levelCurveAllocator,
  levelExporters,
  levelMake,
  levelMeasure,
  levelsMake,
} from "../../module.ts";
import { CHAIN_JOBS, EXPORT_PROFILES, LEVEL_GRADES, levelCurve } from "../../src/server/index.ts";
import { DIFFICULTY_RULERS } from "../../src/server/registries.ts";
import {
  CYCLE_ROWS,
  high32,
  INITIAL_ROWS,
  SPEC_PRESETS,
  specPreset,
  splitMix64,
  tierLadder,
  tierThresholds,
  WIN_RATE_PRECISION,
} from "../../src/shared/index.ts";

const MINUTE = 60_000;
const attributeNames = (product: ProductDeclaration) => product.attributes.map((a) => a.name);
const keyAttributes = (product: ProductDeclaration) => product.attributes.filter((a) => a.key).map((a) => a.name);
const optionalAttributes = (product: ProductDeclaration) =>
  product.attributes.filter((a) => !a.required).map((a) => a.name);

describe("game", () => {
  test("珠车 2 declares its products, jobs, allocator, exporters and players", () => {
    expect(beadBus2Game).toMatchObject({ id: "bead-bus2", title: "Pixel Bus（珠车 2）", errorPrefix: "BEAD_BUS2" });
    expect(beadBus2Game.products.map((p) => p.id)).toEqual([
      "artwork",
      "sprite",
      "backdrop",
      "level",
      "reference_image",
      "style",
      "asset_sheet",
      "model_asset",
      "skin_image",
      "ui_image",
      "vehicle_skin",
      "passenger_skin",
      "audio",
      "procedural_motion",
    ]);
    expect(beadBus2Game.jobs.map((j) => j.type)).toEqual([
      ...CHAIN_JOBS.map((j) => j.type),
      "bead_bus2.sprite_openai",
      "bead_bus2.backdrop_openai",
      "bead_bus2.art_split_openai",
      "bead_bus2.art_pixel_openai_batch",
      "bead_bus2.sprite_openai_batch",
      "bead_bus2.backdrop_openai_batch",
      "bead_bus2.level_make",
      "bead_bus2.level_build",
      "bead_bus2.level_measure",
      "bead_bus2.levels_make",
      "bead_bus2.style_finalize",
      "bead_bus2.reference_image_generate",
      "bead_bus2.skin_image_generate",
      "bead_bus2.home_image_generate",
      "bead_bus2.ui_image_generate",
      "bead_bus2.vehicle_skin_compose",
      "bead_bus2.passenger_skin_compose",
      "bead_bus2.skin_parts_generate",
      "bead_bus2.asset_sheet_generate",
      "bead_bus2.asset_sheet_slice",
      "bead_bus2.asset_sheet_slice_ui",
      "bead_bus2.audio_generate",
      "bead_bus2.audio_synthesize",
      "bead_bus2.audio_conform",
      "bead_bus2.model_skin",
      "bead_bus2.model_ui",
      "bead_bus2.orchard_coach_v1",
      "bead_bus2.home_title",
      "bead_bus2.motion_generate",
      "bead_bus2.home_image_focus",
    ]);
    expect(beadBus2Game.allocators?.map((a) => [a.id, a.default, a.products])).toEqual([
      ["level_curve", true, ["level"]],
    ]);
    expect(levelCurveAllocator.curves).toEqual([levelCurve]);
    // 每个导出档案一个导出格式（B2-0013 §2）；交付包用平台的 asset-pack，游戏只声明各产品的交付映射（ADR-0044 §7）。
    expect(beadBus2Game.exporters?.map((e) => e.format)).toEqual([...EXPORT_PROFILES.map((p) => `bead-bus2.${p.key}`)]);
    expect(
      beadBus2Game.products
        .filter((p) => p.delivery !== undefined)
        .map((p) => p.id)
        .sort(),
    ).toEqual(["audio", "procedural_motion", "skin_image", "ui_image"]);
    expect(levelExporters.map((e) => e.format)).toContain("bead-bus2.client");
  });

  test("the players are the entries of B2-0009 §1; every html of the player root is a declared entry", () => {
    expect(beadBus2Game.players?.map((p) => [p.id, p.entry, p.uses, p.products])).toEqual([
      ["level_play", "level.html", ["PLAY"], ["level"]],
      ["level_preview", "level-preview.html", ["PREVIEW"], ["level"]],
      ["artwork_view", "artwork.html", ["PREVIEW"], ["artwork"]],
      ["motion_view", "motion.html", ["PLAY", "PREVIEW"], ["procedural_motion"]],
    ]);
    // Vite 按根目录的 html 建入口：多一个没声明的 html 就是孤儿入口。
    const htmls = readdirSync(new URL("../../player/", import.meta.url)).filter((f) => f.endsWith(".html"));
    expect(htmls.sort()).toEqual((beadBus2Game.players ?? []).map((p) => p.entry).sort());
  });

  test("error codes carry the prefix and Chinese titles; jobs list only declared codes", () => {
    const codes = (beadBus2Game.errors ?? []).map((e) => e.code);
    expect(codes).toEqual([
      "BEAD_BUS2_SKIN_SELECTION_INVALID",
      "BEAD_BUS2_NO_WORDS",
      "BEAD_BUS2_WRITE_FAILED",
      "BEAD_BUS2_WRITE_INVALID",
      "BEAD_BUS2_NO_CANDIDATE",
      "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
      "BEAD_BUS2_ASSET_NOT_ADMITTED",
      "BEAD_BUS2_GRID_UNMET",
      "BEAD_BUS2_HOME_FOCUS_INVALID",
      "BEAD_BUS2_REFERENCE_UNUSABLE",
      "BEAD_BUS2_AUDIO_UNUSABLE",
      "BEAD_BUS2_AUDIO_NOT_BOUGHT",
      "BEAD_BUS2_AUDIO_RANGE",
      "BEAD_BUS2_SHEET_UNMET",
      "BEAD_BUS2_PROMPT_TOO_LONG",
      "BEAD_BUS2_SPEC_INVALID",
      "BEAD_BUS2_BASE_UNBUILDABLE",
      "BEAD_BUS2_READINGS_UNKNOWN",
      "BEAD_BUS2_CONSTRAINT_UNMET",
    ]);
    for (const error of beadBus2Game.errors ?? [])
      expect(error.retryable, error.code).toBe(
        ["BEAD_BUS2_WRITE_FAILED", "BEAD_BUS2_NO_CANDIDATE", "BEAD_BUS2_AUDIO_NOT_BOUGHT"].includes(error.code),
      );
    for (const error of beadBus2Game.errors ?? []) expect(error.title).toMatch(/[一-鿿]/);
    for (const job of beadBus2Game.jobs) for (const code of job.errors ?? []) expect(codes).toContain(code);
  });
});

describe("products", () => {
  test("artwork (B2-0005 §6): a palette PNG with its picture, source kind, preset size and measured counts", () => {
    expect(attributeNames(artwork)).toEqual([
      "source_kind",
      "title",
      "size",
      "transparent",
      "chain",
      "chain_version",
      "card",
      "vocab_version",
      "pick_craft",
      "pick_craft_version",
      "regions",
      "coupling",
      "outline_width",
      "weight_sigma",
      "symmetry",
      "colors",
      "readable",
      "fidelity",
      "edge_density",
      "mean_region",
      "picture_model",
      "picture_model_version",
      "picture_hit",
      "picture_loss",
      "choice",
      "choice_1",
      "choice_2",
      "choice_3",
      "choice_4",
      "choice_5",
      "big_share",
      "narrow",
      "occluded_share",
      "top_region",
      "row_colors",
      "noise",
      "locked",
      "leak",
      "region_cv",
      "max_gate_share",
      "color_entropy",
      "outline_coverage",
      "colorfulness",
      "pattern_kl",
      "area_w1",
      "flat_noise",
      "eff_colors",
      "mirror",
      "edge_de",
      "hard_edges",
      "lock_depth",
      "beads",
      "accent_colors",
      "min_color_beads",
      "layers",
      "occluded_colors",
      "occluded_cars",
      "max_occlusion",
      "dependency_cycles",
      "ceiling_dock",
    ]);
    // 卡片与关键属性条（ADR-0034）：尺寸与链路两个标签，颜色数、保真分、画面命中三个读数（B2-0006 §8.5）；宽高由尺寸
    // 推出，不存。
    expect(artwork.attributes.filter((a) => a.key).map((a) => a.name)).toEqual([
      "size",
      "chain",
      "colors",
      "readable",
      "fidelity",
      "picture_hit",
    ]);
    // 卡可空：手写故事、导入、合成的没有卡。
    expect(artwork.attributes.find((a) => a.name === "card")).toMatchObject({ type: "STRING", required: false });
    // 合成的画作记下角色与背景（B2-0017 §5），其余来源没有：两个来源都可空。
    expect(artwork.sources?.map((s) => [s.role, s.product, s.required])).toEqual([
      ["sprite", "sprite", false],
      ["backdrop", "backdrop", false],
    ]);
    expect(artwork.media).toEqual({ content: ["image/png"], report: ["application/vnd.erp4.report+json"] });
    const size = artwork.attributes.find((a) => a.name === "size");
    expect(size?.enum_values?.map((v) => v.value)).toEqual(["s17x18", "s24x28", "s30x32", "s38x42", "s38x52"]);
    const source = artwork.attributes.find((a) => a.name === "source_kind");
    expect(source?.enum_values?.map((v) => v.value)).toEqual(["generated", "imported", "procedural", "composed"]);
  });

  test("level (B2-0003 §4): the full attribute table; unknown readings are absent and diagnostics stay in reports", () => {
    expect(attributeNames(level)).toEqual([
      "title",
      "mech_level",
      "spec_key",
      "spec_digest",
      "seed",
      "size",
      "width",
      "height",
      "beads",
      "colors",
      "colors_source",
      "cars",
      "steps",
      "columns",
      "seat_cap",
      "mech_freeze",
      "mech_pair",
      "mech_mystery",
      "mech_tunnel",
      "mech_kinds",
      "mech_total",
      "mechanisms",
      "teach_ok",
      "base_blind",
      "difficulty_model",
      "difficulty_model_version",
      "win_rate",
      "win_games",
      "l1_win_rate",
      "l3_win_rate",
      "info_gap",
      "fatal_share",
      "trap_depth",
      "trap_depth_max",
      "dock_pressure",
      "critical",
      "decisions",
      "blind_steps",
      "readings_exact",
      "spec_hit",
    ]);
    expect(keyAttributes(level)).toEqual(["mech_level", "size", "colors", "cars", "win_rate", "spec_hit"]);
    expect(optionalAttributes(level)).toEqual([
      "win_rate",
      "win_games",
      "l1_win_rate",
      "l3_win_rate",
      "info_gap",
      "fatal_share",
      "trap_depth",
      "trap_depth_max",
      "dock_pressure",
      "critical",
      "decisions",
      "blind_steps",
    ]);
    // 列表关键列（B2-0003 §4）：规格、机制密度、胜率、命中规格、尺寸、颜色数、车数。
    expect(level.summary_attributes).toEqual([
      "spec_key",
      "mech_level",
      "win_rate",
      "spec_hit",
      "size",
      "colors",
      "cars",
    ]);
    const attr = (name: string) => level.attributes.find((a) => a.name === name);
    // 规格名是枚举：各预设加「自定义」，显示中文；尺寸只写「24×28」。
    expect(attr("spec_key")?.enum_values).toEqual([
      ...SPEC_PRESETS.map((s) => ({ value: s.key, title: s.title })),
      { value: "custom", title: "自定义" },
    ]);
    expect(attr("size")?.title).toBe("尺寸");
    expect(attr("size")?.enum_values?.[1]).toEqual({ value: "s24x28", title: "24×28" });
    expect(attr("size")?.enum_values?.map((v) => v.value)).toEqual([
      "s17x18",
      "s24x28",
      "s30x32",
      "s38x42",
      "s38x52",
      "custom",
    ]);
    // ENUM values come from the registries (B2-0003 §4).
    expect(attr("difficulty_model")).toMatchObject({ type: "ENUM", required: true });
    expect(attr("difficulty_model")?.enum_values?.map((v) => v.value)).toEqual([...DIFFICULTY_RULERS.keys]);
    expect(attr("difficulty_model_version")).toMatchObject({ type: "INTEGER", required: true });
    expect(attr("mechanisms")).toMatchObject({ type: "LIST", item_type: "ENUM", constraints: { max_items: 4 } });
    expect(["teach_ok", "readings_exact", "spec_hit"].map((n) => attr(n)?.type)).toEqual([
      "BOOLEAN",
      "BOOLEAN",
      "BOOLEAN",
    ]);
    expect(attr("seat_cap")?.constraints).toEqual({ min: 1, max: 64 });
    // 枚举值显示中文，尺寸直接写「24×28」；不出现英文键。
    for (const a of level.attributes)
      for (const v of a.enum_values ?? []) expect(v.title, a.name).toMatch(/[一-鿿]|^\d+×\d+$/);
    expect(level.sources).toEqual([{ role: "artwork", title: "画作", product: "artwork", required: true }]);
    expect(level.media).toEqual({ content: ["application/json"], report: ["application/vnd.erp4.report+json"] });
    expect(level.default_grades).toBe(LEVEL_GRADES);
  });
});

describe("jobs", () => {
  test("shapes, queues and timeouts follow B2-0004/0005/0006", () => {
    expect(
      beadBus2Game.jobs.map((j) => [
        j.type,
        j.kind,
        "execution" in j ? j.execution : null,
        j.visibility ?? "PUBLIC",
        j.queue ?? null,
        j.paid ?? false,
        j.timeout_ms ?? null,
      ]),
    ).toEqual([
      // 像素画链路（B2-0016 §7）：都是公开的出画 Job，形状由各自声明。
      ...CHAIN_JOBS.map((j) => [
        j.type,
        "PRODUCTION",
        "execution" in j ? j.execution : null,
        "PUBLIC",
        null,
        j.paid ?? false,
        j.timeout_ms ?? null,
      ]),
      // 角色、背景链路（B2-0017 §2、§3）：付费的公开出图 Job。
      ["bead_bus2.sprite_openai", "PRODUCTION", "ORCHESTRATED", "PUBLIC", null, true, 15 * MINUTE],
      ["bead_bus2.backdrop_openai", "PRODUCTION", "ORCHESTRATED", "PUBLIC", null, true, 15 * MINUTE],
      // 分开出图（B2-0017 §4）：复合任务，子任务里有 CPU 叶子（合成），用 CPU 编排队列。
      [
        "bead_bus2.art_split_openai",
        "COMPOSITE",
        "ORCHESTRATED",
        "PUBLIC",
        "jobs.compute_orchestration",
        true,
        20 * MINUTE,
      ],
      // 付费出图的批量（B2-0017 §4）：平台批量队列，超时与付费标记取声明本身（不在此锁定）。
      ...["art_pixel_openai_batch", "sprite_openai_batch", "backdrop_openai_batch"].map((key) => {
        const job = beadBus2Game.jobs.find((j) => j.type === `bead_bus2.${key}`);
        return [`bead_bus2.${key}`, "BATCH", null, "PUBLIC", null, job?.paid ?? false, job?.timeout_ms ?? null];
      }),
      [
        "bead_bus2.level_make",
        "PRODUCTION",
        "ORCHESTRATED",
        "PUBLIC",
        "jobs.compute_orchestration",
        false,
        60 * MINUTE,
      ],
      ["bead_bus2.level_build", "PLAIN", "LEAF", "INTERNAL", "jobs.compute", false, 30 * MINUTE],
      ["bead_bus2.level_measure", "PLAIN", "LEAF", "INTERNAL", "jobs.compute", false, 30 * MINUTE],
      ["bead_bus2.levels_make", "BATCH", null, "PUBLIC", null, false, null],
      // 风格（ADR-0042 §3）：定版是免费的叶子；参考图生成买一张图（超时取声明本身）。
      ["bead_bus2.style_finalize", "PRODUCTION", "LEAF", "PUBLIC", null, false, null],
      [
        "bead_bus2.reference_image_generate",
        "PRODUCTION",
        "ORCHESTRATED",
        "PUBLIC",
        null,
        true,
        beadBus2Game.jobs.find((j) => j.type === "bead_bus2.reference_image_generate")?.timeout_ms ?? null,
      ],
      // 皮肤图与界面图（ADR-0042 §4）：各买一张网格图（超时取声明本身）。
      ...[
        "skin_image_generate",
        "home_image_generate",
        "ui_image_generate",
        "vehicle_skin_compose",
        "passenger_skin_compose",
        "skin_parts_generate",
        "asset_sheet_generate",
      ].map((key) => {
        const composed = key.endsWith("_compose");
        return [
          `bead_bus2.${key}`,
          "PRODUCTION",
          composed ? "LEAF" : "ORCHESTRATED",
          "PUBLIC",
          null,
          !composed,
          beadBus2Game.jobs.find((j) => j.type === `bead_bus2.${key}`)?.timeout_ms ?? null,
        ];
      }),
      // 组图切分（ADR-0042 §6）：免费的叶子。
      ...["asset_sheet_slice", "asset_sheet_slice_ui"].map((key) => [
        `bead_bus2.${key}`,
        "PRODUCTION",
        "LEAF",
        "PUBLIC",
        null,
        false,
        beadBus2Game.jobs.find((j) => j.type === `bead_bus2.${key}`)?.timeout_ms ?? null,
      ]),
      // 音频（ADR-0042 §7）：生成是付费的编排（买一段再规整）；本地合成与规整是免费的叶子。
      [
        "bead_bus2.audio_generate",
        "PRODUCTION",
        "ORCHESTRATED",
        "PUBLIC",
        null,
        true,
        beadBus2Game.jobs.find((j) => j.type === "bead_bus2.audio_generate")?.timeout_ms ?? null,
      ],
      ...[
        "audio_synthesize",
        "audio_conform",
        "model_skin",
        "model_ui",
        "orchard_coach_v1",
        "home_title",
        "motion_generate",
        "home_image_focus",
      ].map((key) => [
        `bead_bus2.${key}`,
        "PRODUCTION",
        "LEAF",
        "PUBLIC",
        null,
        false,
        beadBus2Game.jobs.find((j) => j.type === `bead_bus2.${key}`)?.timeout_ms ?? null,
      ]),
    ]);
  });

  test("audio generation (ADR-0042 §7): a paid orchestration over one audio.generate child", () => {
    expect(beadBus2Game.jobs.find((j) => j.type === "bead_bus2.audio_generate")).toMatchObject({
      kind: "PRODUCTION",
      product: "audio",
      execution: "ORCHESTRATED",
      child_types: ["audio.generate"],
      paid: true,
      inputs: ["image_references"],
    });
  });

  test("level making (B2-0010 §1): a run over one build child per candidate and measure children", () => {
    expect(levelMake).toMatchObject({
      product: "level",
      inputs: ["artwork"],
      max_items: 3,
      child_types: ["bead_bus2.level_build", "bead_bus2.level_measure"],
      errors: [
        "BEAD_BUS2_SPEC_INVALID",
        "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
        "BEAD_BUS2_BASE_UNBUILDABLE",
        "BEAD_BUS2_READINGS_UNKNOWN",
        "BEAD_BUS2_CONSTRAINT_UNMET",
      ],
      steps: [
        { key: "admit", title: "准入" },
        { key: "pick", title: "挑选" },
        { key: "fallback", title: "兜底" },
        { key: "emit", title: "落件" },
      ],
    });
    expect(Object.keys(levelMake.params.shape)).toEqual([
      "artwork",
      "spec",
      "mechanisms",
      "seed",
      "candidates",
      "count",
      "config",
    ]);
    const parse = (raw: object) => levelMake.params.safeParse({ artwork: "a", spec: "easy", ...raw });
    expect(parse({ candidates: 1, count: 1 }).success).toBe(true);
    expect(parse({ candidates: 64, count: 3 }).success).toBe(true);
    expect(parse({ candidates: 65 }).success).toBe(false);
    // The overlay: none / light / medium / heavy, none when omitted (R51); anything else is refused.
    expect(levelMake.params.parse({ artwork: "a", spec: "easy" }).mechanisms).toBe("none");
    for (const mechanisms of ["none", "light", "medium", "heavy"])
      expect(parse({ mechanisms }).success, mechanisms).toBe(true);
    for (const mechanisms of ["mixed", "extreme", 1, null])
      expect(parse({ mechanisms }).success, String(mechanisms)).toBe(false);
    expect(parse({ candidates: 0 }).success).toBe(false);
    expect(parse({ count: 4, candidates: 8 }).success).toBe(false);
    expect(parse({ count: 3, candidates: 2 }).error?.issues[0]).toMatchObject({ path: ["count"] });
    expect(parse({ spec: "nope" }).success).toBe(false);
    expect(parse({ on_unreachable: "nearest" }).success).toBe(false);
    expect(parse({ spec: "teach-freeze" }).success).toBe(true);
    expect(parse({ spec: { ...specPreset("regular"), on_unreachable: "nearest" } }).success).toBe(false);
    expect(levelBuild).toMatchObject({ kind: "PLAIN", visibility: "INTERNAL", queue: "jobs.compute" });
    expect(levelMeasure).toMatchObject({ kind: "PLAIN", visibility: "INTERNAL", queue: "jobs.compute" });
  });

  test("public level schemas expose supported presets, titled strategies and editable fixed-length intervals", () => {
    const schema = jsonSchemaOf(levelMake.params);
    const properties = schema.properties as Record<string, Record<string, unknown>>;
    const options = properties.spec?.oneOf as Record<string, unknown>[];
    expect(options.map((option) => option.const ?? option.title)).toEqual([
      ...SPEC_PRESETS.map((s) => s.key),
      "自定义规格",
    ]);
    expect(options.slice(0, 3).map((option) => option.title)).toEqual(["轻松", "常规（主力）", "难（少量）"]);
    expect(SPEC_PRESETS.slice(0, 3).map((s) => s.title)).toEqual(["轻松", "常规", "难"]);
    const custom = options[SPEC_PRESETS.length]?.properties as Record<string, Record<string, unknown>>;
    const structure = custom.structure?.properties as Record<string, Record<string, unknown>>;
    expect(structure.colors?.anyOf).toContainEqual(
      expect.objectContaining({ type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 }),
    );
    const difficulty = custom.difficulty?.properties as Record<string, Record<string, unknown>>;
    expect(difficulty.model?.oneOf).toEqual([
      expect.objectContaining({ const: "l2", title: DIFFICULTY_RULERS.get("l2").title }),
    ]);
    const customSpec = { key: "mine", title: "自定义", difficulty: { model: "l2", tier: "regular" } };
    expect(levelMake.params.parse({ artwork: "a", spec: customSpec }).spec).toMatchObject({
      ...customSpec,
      structure: {
        seat_cap: null,
        colors: null,
        blind_max: null,
        dock_slack_min: null,
        mechanisms: null,
      },
    });
    expect(levelMake.params.safeParse({ artwork: "a", spec: { ...customSpec, difficulty: {} } }).success).toBe(false);
    expect(levelMake.params.safeParse({ artwork: "a", spec: "easy", player: { strategy: "lookahead" } }).success).toBe(
      false,
    );
  });

  test("paid batches rank by the game's preferences and take only the single-image knobs", () => {
    const rows = [
      ["art_pixel_openai", "picture_loss"],
      ["sprite_openai", "sprite_loss"],
      ["backdrop_openai", "backdrop_loss"],
    ] as const;
    expect(beadBus2Game.preferences?.map((p) => p.id)).toEqual(rows.map(([, id]) => id));
    for (const [key, preference] of rows) {
      const batch = beadBus2Game.jobs.find((j) => j.type === `bead_bus2.${key}_batch`);
      if (batch?.kind !== "BATCH") throw new Error(`${key}_batch is a batch`);
      expect(batch).toMatchObject({
        entry_type: `bead_bus2.${key}`,
        select: "ALL",
        paid: true,
        ranking: { preferences: { allowed: [preference], default: preference } },
      });
      expect(batch.ranking?.recommend).toBeGreaterThanOrEqual(1);
      const keys = Object.keys(batch.params.shape);
      // 重放参数只在单张上，批量没有；批量种子必填。
      for (const gone of ["story", "evidence", "candidates", "count", "pick_craft"]) expect(keys).not.toContain(gone);
      expect(keys).toEqual(expect.arrayContaining(["seed", "n", "size"]));
      expect(batch.params.safeParse({}).success).toBe(false);
      expect(batch.params.safeParse({ seed: 1 }).success).toBe(true);
      expect(batch.params.safeParse({ seed: 1, n: 0 }).success).toBe(false);
    }
  });

  test("single paid chains take one story, one evidence and make one item", () => {
    for (const key of ["art_pixel_openai", "sprite_openai", "backdrop_openai"]) {
      const job = beadBus2Game.jobs.find((j) => j.type === `bead_bus2.${key}`);
      if (job?.kind !== "PRODUCTION") throw new Error(`${key} is a production`);
      expect(job.max_items).toBe(1);
      const keys = Object.keys(job.params.shape);
      expect(keys).toEqual(expect.arrayContaining(["story", "evidence", "seed"]));
      for (const gone of ["stories", "candidates", "count", "pick_craft"]) expect(keys).not.toContain(gone);
    }
  });

  test("batch level making plans one level_make per entry with explicit seeds; select ALL", () => {
    expect(levelsMake).toMatchObject({ kind: "BATCH", entry_type: "bead_bus2.level_make", select: "ALL" });
    if (levelsMake.kind !== "BATCH") throw new Error("levels_make is a batch");
    const params = levelsMake.params.parse({
      entries: [
        { artwork: "a1", spec: "easy" },
        { artwork: "a2", spec: "regular", mechanisms: "heavy", seed: 7 },
        { artwork: "a3", spec: "easy", mechanisms: "light" },
      ],
      seed: 2026,
      candidates: 4,
      count: 2,
    });
    const derived = splitMix64(2026n, 3).map(high32);
    expect(levelsMake.plan(params)).toEqual([
      { artwork: "a1", spec: "easy", mechanisms: "none", seed: derived[0], candidates: 4, count: 2 },
      { artwork: "a2", spec: "regular", mechanisms: "heavy", seed: 7, candidates: 4, count: 2 },
      { artwork: "a3", spec: "easy", mechanisms: "light", seed: derived[2], candidates: 4, count: 2 },
    ]);
    for (const entry of levelsMake.plan(params)) expect(levelMake.params.safeParse(entry).success).toBe(true);
    expect(levelsMake.params.safeParse({ ...params, entries: Array(9).fill(params.entries[0]) }).success).toBe(false);
  });

  test("every parameter has a Chinese title, item and evidence references are tagged, preset sizes are titled", () => {
    for (const job of beadBus2Game.jobs) {
      const schema = jsonSchemaOf(job.params) as { properties: Record<string, { title?: string }> };
      for (const [name, property] of Object.entries(schema.properties))
        expect(property.title, `${job.type}.${name}`).toMatch(/[一-鿿]/);
      expect(Object.keys(job.params.shape)).not.toContain("preference");
      expect(Object.keys(job.params.shape)).not.toContain("target_grade");
    }
    const typeOf = (type: string) => {
      const found = beadBus2Game.jobs.find((job) => job.type === type);
      if (found === undefined) throw new Error(`no ${type}`);
      return found;
    };
    const replay = jsonSchemaOf(typeOf("bead_bus2.art_pixel_openai").params) as {
      properties: { evidence: Record<string, unknown> };
    };
    expect(replay.properties.evidence["x-ref"]).toEqual({ kind: "IMAGE_EVIDENCE" });
    const imported = jsonSchemaOf(typeOf("bead_bus2.art_import").params) as { properties: { size: unknown } };
    expect(imported.properties.size).toMatchObject({
      type: "string",
      oneOf: expect.arrayContaining([expect.objectContaining({ const: "s38x52", title: "38×52，默认铺满，6–19 色" })]),
    });
  });
});

describe("random streams", () => {
  test("SplitMix64 matches the reference outputs", () => {
    expect(splitMix64(0n, 1)).toEqual([0xe220a8397b1dcdafn]);
    expect(splitMix64(1234567n, 3)).toEqual([6457827717110365317n, 3203168211198807973n, 9817491932198370423n]);
    expect(high32(0xe220a8397b1dcdafn)).toBe(0xe220a839);
  });
});

describe("tiers, grades and curve (B2-0011)", () => {
  test("the default ladder: teach, challenge, casual, intro, by attribute conditions (§1)", () => {
    expect(tierLadder(DIFFICULTY_RULERS.entries).map((t) => [t.id, t.title])).toEqual([
      ["teach", "教学"],
      ["challenge", "挑战"],
      ["casual", "休闲"],
      ["intro", "入门"],
    ]);
    const rate = (min: number, max: number) => ({ attribute: "win_rate", op: "RANGE", value: { min, max } });
    const below = (x: number) => Math.round((x - WIN_RATE_PRECISION) * 1000) / 1000;
    // One group set per registered model, each group carrying `difficulty_model = m` (B2-0011 §1).
    const expected = (id: string) =>
      DIFFICULTY_RULERS.entries.flatMap((model): unknown[][] => {
        const { challenge, casual } = tierThresholds(model);
        const m = { attribute: "difficulty_model", op: "EQ", value: model.key };
        const groups: Record<string, unknown[][]> = {
          teach: [
            [
              m,
              { attribute: "mech_total", op: "EQ", value: 1 },
              { attribute: "mech_kinds", op: "EQ", value: 1 },
              rate(casual, 1),
              { attribute: "teach_ok", op: "EQ", value: true },
            ],
          ],
          challenge: [[m, rate(0, below(challenge))]],
          // Mechanisms are orthogonal to difficulty (R51): the casual and intro rows read only the win rate.
          casual: [[m, rate(challenge, below(casual))]],
          intro: [[m, rate(casual, 1)]],
        };
        return groups[id] ?? [];
      });
    expect(LEVEL_GRADES.map((g) => [g.id, g.groups])).toEqual(
      ["teach", "challenge", "casual", "intro"].map((id) => [id, expected(id)]),
    );
    // Every group of every grade names its model; a level of an unladdered model falls to UNGRADED.
    for (const grade of LEVEL_GRADES)
      for (const group of grade.groups) expect(group.filter((c) => c.attribute === "difficulty_model")).toHaveLength(1);
    // The l2 thresholds sit in the gaps between its tier intervals: hard < challenge | regular | casual < easy.
    const l2 = DIFFICULTY_RULERS.get("l2");
    const { challenge, casual } = tierThresholds(l2);
    expect(challenge).toBeGreaterThan(l2.meta.tiers.hard?.[1] ?? Number.NaN);
    expect(challenge).toBeLessThan(l2.meta.tiers.regular?.[0] ?? Number.NaN);
    expect(casual).toBeGreaterThan(l2.meta.tiers.regular?.[1] ?? Number.NaN);
    expect(casual).toBeLessThan(l2.meta.tiers.easy?.[0] ?? Number.NaN);
    // Left-closed, right-open on three-decimal values (the platform RANGE is closed): without a teaching level, every
    // stored l2 win rate falls in exactly one of challenge, casual and intro.
    const inRange = (c: { value: unknown }, v: number) => {
      const b = c.value as { min?: number; max?: number };
      return (b.min === undefined || v >= b.min) && (b.max === undefined || v <= b.max);
    };
    for (let k = 0; k <= 1000; k++) {
      const v = k / 1000;
      const matched = LEVEL_GRADES.filter((g) =>
        g.groups.some((group) =>
          group.every((c) =>
            c.attribute === "win_rate" && c.op === "RANGE"
              ? inRange(c, v)
              : c.attribute === "difficulty_model"
                ? c.op === "EQ" && c.value === "l2"
                : c.attribute === "mech_total" && c.op === "EQ" && c.value === 0,
          ),
        ),
      ).map((g) => g.id);
      expect(matched, `l2 ${v}`).toHaveLength(1);
    }
    // 阶梯只读难度模型、胜率与机制计数（R4、R37），都是关卡产品声明过的属性。
    const names = new Set(level.attributes.map((a) => a.name));
    for (const grade of LEVEL_GRADES)
      for (const group of grade.groups) for (const c of group) expect(names.has(c.attribute), c.attribute).toBe(true);
  });

  test("the curve (§3): 16 initial rows and a 4-row cycle; match by grade, size and mechanisms as ranges", () => {
    expect(INITIAL_ROWS.map((r) => [r.key, r.tier, r.sizes.join("|")])).toEqual([
      ["r1", "intro", "s17x18"],
      ["r2", "intro", "s24x28"],
      ["r3", "teach", "s24x28|s30x32"],
      ["r4", "casual", "s30x32"],
      ["r5", "casual", "s30x32"],
      ["r6", "teach", "s30x32"],
      ["r7", "casual", "s38x42"],
      ["r8", "casual", "s38x42"],
      ["r9", "challenge", "s38x42"],
      ["r10", "teach", "s30x32"],
      ["r11", "casual", "s38x52"],
      ["r12", "challenge", "s38x52"],
      ["r13", "intro", "s30x32"],
      ["r14", "teach", "s30x32"],
      ["r15", "casual", "s38x52"],
      ["r16", "casual", "s38x52"],
    ]);
    expect(CYCLE_ROWS.map((r) => [r.key, r.tier])).toEqual([
      ["c1", "casual"],
      ["c2", "casual"],
      ["c3", "challenge"],
      ["c4", "intro"],
    ]);
    expect(levelCurve.initial[0]).toEqual({
      key: "r1",
      match: { grade: "intro" },
      ranges: {
        width: { min: 17, max: 17 },
        height: { min: 18, max: 18 },
        mech_freeze: { min: 0, max: 0 },
        mech_pair: { min: 0, max: 0 },
        mech_mystery: { min: 0, max: 0 },
        mech_tunnel: { min: 0, max: 0 },
      },
    });
    expect(levelCurve.initial[2]?.ranges).toMatchObject({
      width: { min: 24, max: 30 },
      height: { min: 28, max: 32 },
      mech_freeze: { min: 1, max: 1 },
      mech_pair: { min: 0, max: 0 },
    });
    // 「可有」的机制不设区间。
    expect(Object.keys(levelCurve.cycle[0]?.ranges ?? {})).toEqual(["width", "height"]);
    expect(Object.keys(levelCurve.initial[10]?.ranges ?? {})).toEqual(["width", "height", "mech_tunnel"]);
    const grades = new Set(LEVEL_GRADES.map((g) => g.id));
    const names = new Set(level.attributes.map((a) => a.name));
    for (const row of [...levelCurve.initial, ...levelCurve.cycle]) {
      expect("grade" in row.match && grades.has(row.match.grade), row.key).toBe(true);
      for (const name of Object.keys(row.ranges ?? {})) expect(names.has(name), `${row.key}.${name}`).toBe(true);
    }
  });

  test("the rhythm (D3-55): first challenge at 9, after a challenge comes teach or intro; teach before use (D3-31)", () => {
    const rows = Array.from({ length: 40 }, (_, i) => curveRowAt(levelCurve, i));
    const tiers = rows.map((r) => (r !== null && "grade" in r.match ? r.match.grade : null));
    expect(tiers.indexOf("challenge") + 1).toBe(9);
    tiers.forEach((tier, i) => {
      if (tier === "challenge") expect(["teach", "intro"]).toContain(tiers[i + 1]);
    });
    for (const kind of ["freeze", "pair", "mystery", "tunnel"]) {
      const taught = INITIAL_ROWS.findIndex((r) => r.tier === "teach" && r.mechanisms[kind as "freeze"]?.[0] === 1);
      expect(taught, kind).toBeGreaterThan(0);
      for (const row of INITIAL_ROWS.slice(0, taught))
        expect(row.mechanisms[kind as "freeze"], row.key).toEqual([0, 0]);
    }
  });
});
