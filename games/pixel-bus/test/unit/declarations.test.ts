// 声明层（B2-0003、0005、0006、0010、0011）：产品、Job 类型、队列、超时、分配器、导出器与试玩器与设计一致。
import { readdirSync } from "node:fs";
import { jsonSchemaOf, type ProductDeclaration } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import {
  artwork,
  level,
  levelAllocator,
  levelBuild,
  levelExporter,
  levelMake,
  levelMeasure,
  levelsMake,
  pixelBusGame,
} from "../../module.ts";
import { CHAIN_JOBS } from "../../src/server/index.ts";
import { DIFFICULTY_RULERS } from "../../src/server/registries.ts";
import { high32, SPEC_PRESETS, specPreset, splitMix64 } from "../../src/shared/index.ts";

const MINUTE = 60_000;
const attributeNames = (product: ProductDeclaration) => product.attributes.map((a) => a.name);
const keyAttributes = (product: ProductDeclaration) => product.attributes.filter((a) => a.key).map((a) => a.name);
const optionalAttributes = (product: ProductDeclaration) =>
  product.attributes.filter((a) => !a.required).map((a) => a.name);

test("level review distinguishes an exact zero win count from an incomplete measurement", () => {
  const report = level.album_review_note;
  expect(report?.({})).toBe("未完成精测");
  expect(report?.({ win_rate: 0, win_games: 8 })).toBe("未完成精测");
  expect(report?.({ win_rate: 0, win_games: 8, win_wins: 0 })).toBeNull();
  expect(report?.({ win_rate: 0.25, win_games: 8, win_wins: 1 })).toBe("未完成精测");
});

describe("game", () => {
  test("Pixel Bus declares its products, jobs, allocator, exporters and players", () => {
    expect(pixelBusGame).toMatchObject({ id: "pixel-bus", title: "Pixel Bus" });
    expect(pixelBusGame.products.map((p) => p.id)).toEqual([
      "source_artwork",
      "artwork",
      "creative_card",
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
    expect(pixelBusGame.jobs.map((j) => j.type)).toEqual([
      "pixel_bus.creative_card_make",
      "pixel_bus.creative_card_make_batch",
      ...CHAIN_JOBS.map((j) => j.type),
      "pixel_bus.art_import_batch",
      "pixel_bus.sprite_openai",
      "pixel_bus.backdrop_openai",
      "pixel_bus.backdrop_procedural",
      "pixel_bus.art_split_openai",
      "pixel_bus.sprite_openai_batch",
      "pixel_bus.backdrop_openai_batch",
      "pixel_bus.level_make",
      "pixel_bus.level_remeasure",
      "pixel_bus.level_build",
      "pixel_bus.level_measure",
      "pixel_bus.levels_make",
      "pixel_bus.style_finalize",
      "pixel_bus.reference_image_generate",
      "pixel_bus.source_artwork_generate",
      "pixel_bus.source_artwork_generate_batch",
      "pixel_bus.skin_image_generate",
      "pixel_bus.home_image_generate",
      "pixel_bus.ui_image_generate",
      "pixel_bus.vehicle_skin_compose",
      "pixel_bus.passenger_skin_compose",
      "pixel_bus.asset_sheet_generate",
      "pixel_bus.asset_sheet_slice",
      "pixel_bus.asset_sheet_slice_ui",
      "pixel_bus.sheet_compose",
      "pixel_bus.fleet_bake",
      "pixel_bus.fleet_make",
      "pixel_bus.passengers_bake",
      "pixel_bus.passengers_make",
      "pixel_bus.audio_generate",
      "pixel_bus.audio_synthesize",
      "pixel_bus.audio_conform",
      "pixel_bus.audio_batch",
      "pixel_bus.audio_generate_batch",
      "pixel_bus.audio_conform_batch",
      "pixel_bus.model_skin",
      "pixel_bus.model_ui",
      "pixel_bus.home_title",
      "pixel_bus.motion_generate",
      "pixel_bus.home_image_focus",
    ]);
    expect(pixelBusGame.allocators?.map((a) => [a.id, a.default, a.products])).toEqual([
      ["level_requirements", true, ["level"]],
    ]);
    expect(levelAllocator.distinct_source).toEqual({
      product: "level",
      role: "artwork",
      latest_by_content: ["difficulty_model", "difficulty_model_version"],
    });
    // 关卡仅发布客户端包；美术交付由平台 asset-pack 处理。
    expect(pixelBusGame.exporters?.map((e) => e.format)).toEqual(["pixel-bus.client"]);
    expect(
      pixelBusGame.products
        .filter((p) => p.delivery !== undefined)
        .map((p) => p.id)
        .sort(),
    ).toEqual(["audio", "procedural_motion", "skin_image", "ui_image"]);
    expect(pixelBusGame.exporters).toEqual([levelExporter]);
  });

  test("the players are the entries of B2-0009 §1; every html of the player root is a declared entry", () => {
    expect(pixelBusGame.players?.map((p) => [p.id, p.entry, p.uses, p.products])).toEqual([
      ["level_play", "level.html", ["PLAY"], ["level"]],
      ["level_preview", "level-preview.html", ["PREVIEW"], ["level"]],
      ["artwork_view", "artwork.html", ["PREVIEW"], ["artwork"]],
      ["motion_view", "motion.html", ["PLAY", "PREVIEW"], ["procedural_motion"]],
    ]);
    // Vite 按根目录的 html 建入口：多一个没声明的 html 就是孤儿入口。
    const htmls = readdirSync(new URL("../../player/", import.meta.url)).filter((f) => f.endsWith(".html"));
    expect(htmls.sort()).toEqual((pixelBusGame.players ?? []).map((p) => p.entry).sort());
  });

  test("error codes carry the prefix and Chinese titles; jobs list only declared codes", () => {
    const codes = (pixelBusGame.errors ?? []).map((e) => e.code);
    expect(codes).toEqual([
      "PIXEL_BUS_SKIN_SELECTION_INVALID",
      "PIXEL_BUS_NO_WORDS",
      "PIXEL_BUS_WRITE_FAILED",
      "PIXEL_BUS_WRITE_INVALID",
      "PIXEL_BUS_NO_CANDIDATE",
      "PIXEL_BUS_SCENE_INVALID",
      "PIXEL_BUS_ARTWORK_NOT_ADMITTED",
      "PIXEL_BUS_ASSET_NOT_ADMITTED",
      "PIXEL_BUS_GRID_UNMET",
      "PIXEL_BUS_HOME_FOCUS_INVALID",
      "PIXEL_BUS_REFERENCE_UNUSABLE",
      "PIXEL_BUS_AUDIO_UNUSABLE",
      "PIXEL_BUS_AUDIO_NOT_BOUGHT",
      "PIXEL_BUS_AUDIO_INTERRUPTED",
      "PIXEL_BUS_AUDIO_RANGE",
      "PIXEL_BUS_SHEET_INTERRUPTED",
      "PIXEL_BUS_SHEET_UNMET",
      "PIXEL_BUS_PROMPT_TOO_LONG",
      "PIXEL_BUS_SPEC_INVALID",
      "PIXEL_BUS_BASE_UNBUILDABLE",
      "PIXEL_BUS_READINGS_UNKNOWN",
      "PIXEL_BUS_CONSTRAINT_UNMET",
    ]);
    for (const error of pixelBusGame.errors ?? [])
      expect(error.retryable, error.code).toBe(
        [
          "PIXEL_BUS_WRITE_FAILED",
          "PIXEL_BUS_NO_CANDIDATE",
          "PIXEL_BUS_AUDIO_NOT_BOUGHT",
          "PIXEL_BUS_AUDIO_INTERRUPTED",
          "PIXEL_BUS_SHEET_INTERRUPTED",
        ].includes(error.code),
      );
    for (const error of pixelBusGame.errors ?? []) expect(error.title).toMatch(/[一-鿿]/);
    for (const job of pixelBusGame.jobs) for (const code of job.errors ?? []) expect(codes).toContain(code);
  });
});

describe("products", () => {
  test("artwork (B2-0005 §6): a palette PNG with its picture, source kind, preset size and measured counts", () => {
    expect(artwork.review_required).toBe(true);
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
    // 卡可空：手填美术设计、导入、合成的没有卡。
    expect(artwork.attributes.find((a) => a.name === "card")).toMatchObject({ type: "STRING", required: false });
    // 各工艺按需绑定原图、云端引导、创意卡或分层素材。
    expect(artwork.sources?.map((s) => [s.role, s.product, s.required])).toEqual([
      ["painting", "source_artwork", false],
      ["original", "reference_image", false],
      ["reference", "reference_image", false],
      ["creative_card", "creative_card", false],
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
      "teach_structure",
      "base_blind",
      "difficulty_model",
      "difficulty_model_version",
      "win_rate",
      "win_wins",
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
      "teach_structure",
      "win_rate",
      "win_wins",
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
    // 默认列表比较尺寸、步数和测量读数；机制与其他专业属性仍可选列。
    expect(level.summary_attributes).toEqual(["size", "steps", "difficulty_model", "win_rate", "spec_hit"]);
    const attr = (name: string) => level.attributes.find((a) => a.name === name);
    // 规格名是枚举：各预设加「自定义」，显示中文；尺寸只写「24×28」。
    expect(attr("spec_key")?.enum_values).toEqual([
      ...SPEC_PRESETS.map((s) => ({ value: s.key, title: s.title })),
      { value: "custom", title: "自定义" },
    ]);
    expect(attr("size")?.title).toBe("尺寸");
    expect(attr("size")?.enum_values?.[1]).toEqual({ value: "s24x28", title: "24×28" });
    expect(attr("size")?.enum_values?.map((v) => v.value)).toEqual(["s17x18", "s24x28", "s30x32", "s38x42", "s38x52"]);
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
    expect(level.sources).toEqual([
      { role: "artwork", title: "画作", product: "artwork", required: true },
      { role: "measured_from", title: "重测前的关卡", product: "level", required: false, production_only: true },
    ]);
    expect(level.media).toEqual({ content: ["application/json"], report: ["application/vnd.erp4.report+json"] });
    expect(level.slot_spec).toBeDefined();
  });
});

describe("jobs", () => {
  test("shapes, queues and timeouts follow B2-0004/0005/0006", () => {
    expect(
      pixelBusGame.jobs.map((j) => [
        j.type,
        j.kind,
        "execution" in j ? j.execution : null,
        j.visibility ?? "PUBLIC",
        j.queue ?? null,
        j.paid ?? false,
        j.timeout_ms ?? null,
      ]),
    ).toEqual([
      ["pixel_bus.creative_card_make", "PRODUCTION", "ORCHESTRATED", "PUBLIC", null, true, null],
      ["pixel_bus.creative_card_make_batch", "BATCH", null, "PUBLIC", null, true, null],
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
      ["pixel_bus.art_import_batch", "BATCH", null, "PUBLIC", null, false, null],
      // 角色、背景链路（B2-0017 §2、§3）：付费的公开出图 Job。
      ["pixel_bus.sprite_openai", "PRODUCTION", "ORCHESTRATED", "PUBLIC", null, true, 15 * MINUTE],
      ["pixel_bus.backdrop_openai", "PRODUCTION", "ORCHESTRATED", "PUBLIC", null, true, 15 * MINUTE],
      ["pixel_bus.backdrop_procedural", "PRODUCTION", "LEAF", "PUBLIC", null, false, MINUTE],
      // 等待编排子任务的复合任务由平台分配父队列。
      ["pixel_bus.art_split_openai", "COMPOSITE", "ORCHESTRATED", "PUBLIC", null, true, 20 * MINUTE],
      // 付费出图的批量（B2-0017 §4）：平台批量队列，超时与付费标记取声明本身（不在此锁定）。
      ...["sprite_openai_batch", "backdrop_openai_batch"].map((key) => {
        const job = pixelBusGame.jobs.find((j) => j.type === `pixel_bus.${key}`);
        return [`pixel_bus.${key}`, "BATCH", null, "PUBLIC", null, job?.paid ?? false, job?.timeout_ms ?? null];
      }),
      [
        "pixel_bus.level_make",
        "PRODUCTION",
        "ORCHESTRATED",
        "PUBLIC",
        "jobs.compute_orchestration",
        false,
        60 * MINUTE,
      ],
      ["pixel_bus.level_remeasure", "PRODUCTION", "LEAF", "PUBLIC", "jobs.compute", false, 30 * MINUTE],
      ["pixel_bus.level_build", "PLAIN", "LEAF", "INTERNAL", "jobs.compute", false, 30 * MINUTE],
      ["pixel_bus.level_measure", "PLAIN", "LEAF", "INTERNAL", "jobs.compute", false, 30 * MINUTE],
      ["pixel_bus.levels_make", "BATCH", null, "PUBLIC", null, false, null],
      // 风格（ADR-0042 §3）：定版是免费的叶子；参考图生成买一张图（超时取声明本身）。
      ["pixel_bus.style_finalize", "PRODUCTION", "LEAF", "PUBLIC", null, false, null],
      [
        "pixel_bus.reference_image_generate",
        "PRODUCTION",
        "ORCHESTRATED",
        "PUBLIC",
        null,
        true,
        pixelBusGame.jobs.find((j) => j.type === "pixel_bus.reference_image_generate")?.timeout_ms ?? null,
      ],
      [
        "pixel_bus.source_artwork_generate",
        "PRODUCTION",
        "ORCHESTRATED",
        "PUBLIC",
        null,
        true,
        pixelBusGame.jobs.find((j) => j.type === "pixel_bus.source_artwork_generate")?.timeout_ms ?? null,
      ],
      ["pixel_bus.source_artwork_generate_batch", "BATCH", null, "PUBLIC", null, true, null],
      // 皮肤图与界面图（ADR-0042 §4）：各买一张网格图（超时取声明本身）。
      ...[
        "skin_image_generate",
        "home_image_generate",
        "ui_image_generate",
        "vehicle_skin_compose",
        "passenger_skin_compose",
        "asset_sheet_generate",
      ].map((key) => {
        const composed = key.endsWith("_compose");
        return [
          `pixel_bus.${key}`,
          "PRODUCTION",
          composed ? "LEAF" : "ORCHESTRATED",
          "PUBLIC",
          null,
          !composed,
          pixelBusGame.jobs.find((j) => j.type === `pixel_bus.${key}`)?.timeout_ms ?? null,
        ];
      }),
      // 组图切分（ADR-0042 §6）：免费的叶子。
      ...["asset_sheet_slice", "asset_sheet_slice_ui"].map((key) => [
        `pixel_bus.${key}`,
        "PRODUCTION",
        "LEAF",
        "PUBLIC",
        "jobs.compute",
        false,
        pixelBusGame.jobs.find((j) => j.type === `pixel_bus.${key}`)?.timeout_ms ?? null,
      ]),
      ["pixel_bus.sheet_compose", "COMPOSITE", "ORCHESTRATED", "PUBLIC", null, true, null],
      ...["fleet", "passengers"].flatMap((key) => [
        [`pixel_bus.${key}_bake`, "PRODUCTION", "LEAF", "INTERNAL", null, false, null],
        [
          `pixel_bus.${key}_make`,
          "COMPOSITE",
          "ORCHESTRATED",
          "PUBLIC",
          null,
          false,
          pixelBusGame.jobs.find((j) => j.type === `pixel_bus.${key}_make`)?.timeout_ms,
        ],
      ]),
      // 音频（ADR-0042 §7）：生成是付费的编排（买一段再规整）；本地合成与规整是免费的叶子。
      [
        "pixel_bus.audio_generate",
        "PRODUCTION",
        "ORCHESTRATED",
        "PUBLIC",
        null,
        true,
        pixelBusGame.jobs.find((j) => j.type === "pixel_bus.audio_generate")?.timeout_ms ?? null,
      ],
      ...["audio_synthesize", "audio_conform"].map((key) => [
        `pixel_bus.${key}`,
        "PRODUCTION",
        "LEAF",
        "PUBLIC",
        "jobs.compute",
        false,
        null,
      ]),
      ["pixel_bus.audio_batch", "COMPOSITE", "ORCHESTRATED", "PUBLIC", null, false, null],
      ["pixel_bus.audio_generate_batch", "COMPOSITE", "ORCHESTRATED", "PUBLIC", null, true, null],
      ["pixel_bus.audio_conform_batch", "COMPOSITE", "ORCHESTRATED", "PUBLIC", null, false, null],
      ...["model_skin", "model_ui", "home_title", "motion_generate", "home_image_focus"].map((key) => [
        `pixel_bus.${key}`,
        "PRODUCTION",
        "LEAF",
        "PUBLIC",
        null,
        false,
        pixelBusGame.jobs.find((j) => j.type === `pixel_bus.${key}`)?.timeout_ms ?? null,
      ]),
    ]);
  });

  test("audio generation (ADR-0042 §7): a paid orchestration over one audio.generate child", () => {
    expect(pixelBusGame.jobs.find((j) => j.type === "pixel_bus.audio_generate")).toMatchObject({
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
      child_types: ["pixel_bus.level_build", "pixel_bus.level_measure"],
      errors: [
        "PIXEL_BUS_SPEC_INVALID",
        "PIXEL_BUS_ARTWORK_NOT_ADMITTED",
        "PIXEL_BUS_BASE_UNBUILDABLE",
        "PIXEL_BUS_READINGS_UNKNOWN",
        "PIXEL_BUS_CONSTRAINT_UNMET",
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
    expect(options.slice(0, 4).map((option) => option.title)).toEqual(["启蒙", "轻松", "常规（主力）", "难（少量）"]);
    expect(SPEC_PRESETS.slice(0, 4).map((s) => s.title)).toEqual(["启蒙", "轻松", "常规", "难"]);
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
      ["sprite_openai", "sprite_loss"],
      ["backdrop_openai", "backdrop_loss"],
    ] as const;
    expect(pixelBusGame.preferences?.map((p) => p.id)).toEqual(rows.map(([, id]) => id));
    for (const [key, preference] of rows) {
      const batch = pixelBusGame.jobs.find((j) => j.type === `pixel_bus.${key}_batch`);
      if (batch?.kind !== "BATCH") throw new Error(`${key}_batch is a batch`);
      expect(batch).toMatchObject({
        entry_type: `pixel_bus.${key}`,
        select: "ALL",
        paid: true,
        ranking: { preferences: { allowed: [preference], default: preference } },
      });
      expect(batch.ranking?.recommend).toBeGreaterThanOrEqual(1);
      const keys = Object.keys(batch.params.shape);
      // 重放参数只在单张上，批量没有；批量种子必填。
      for (const gone of ["design", "evidence", "candidates", "count", "pick_craft"]) expect(keys).not.toContain(gone);
      expect(keys).toEqual(expect.arrayContaining(["seed", "n", "size"]));
      expect(batch.params.safeParse({}).success).toBe(false);
      expect(batch.params.safeParse({ seed: 1 }).success).toBe(true);
      expect(batch.params.safeParse({ seed: 1, n: 0 }).success).toBe(false);
    }
  });

  test("single paid chains take one design, one evidence and make one item", () => {
    for (const key of ["sprite_openai", "backdrop_openai"]) {
      const job = pixelBusGame.jobs.find((j) => j.type === `pixel_bus.${key}`);
      if (job?.kind !== "PRODUCTION") throw new Error(`${key} is a production`);
      expect(job.max_items).toBe(1);
      const keys = Object.keys(job.params.shape);
      expect(keys).toEqual(expect.arrayContaining(["design", "evidence", "seed"]));
      for (const gone of ["designs", "candidates", "count", "pick_craft"]) expect(keys).not.toContain(gone);
    }
  });

  test("batch level making plans one level_make per entry with explicit seeds; select ALL", () => {
    expect(levelsMake).toMatchObject({ kind: "BATCH", entry_type: "pixel_bus.level_make", select: "ALL" });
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
    for (const job of pixelBusGame.jobs) {
      const schema = jsonSchemaOf(job.params) as { properties: Record<string, { title?: string }> };
      for (const [name, property] of Object.entries(schema.properties))
        expect(property.title, `${job.type}.${name}`).toMatch(/[一-鿿]/);
      expect(Object.keys(job.params.shape)).not.toContain("preference");
    }
    const typeOf = (type: string) => {
      const found = pixelBusGame.jobs.find((job) => job.type === type);
      if (found === undefined) throw new Error(`no ${type}`);
      return found;
    };
    const replay = jsonSchemaOf(typeOf("pixel_bus.sprite_openai").params) as {
      properties: { evidence: Record<string, unknown> };
    };
    expect(replay.properties.evidence["x-ref"]).toEqual({ kind: "IMAGE_EVIDENCE" });
    const imported = jsonSchemaOf(typeOf("pixel_bus.art_import").params) as { properties: { size: unknown } };
    expect(imported.properties.size).toMatchObject({
      readOnly: true,
      type: "string",
      oneOf: expect.arrayContaining([expect.objectContaining({ const: "s38x52", title: "38×52" })]),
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

test("each public production has one method and every product can be created or imported", () => {
  const methods = pixelBusGame.production_methods ?? [];
  const covered = methods.flatMap((m) => (m.batch_type ? [m.type, m.batch_type] : [m.type]));
  const publicJobs = pixelBusGame.jobs.filter((j) => j.kind !== "PLAIN" && j.visibility !== "INTERNAL");
  expect(covered.sort()).toEqual(publicJobs.map((j) => j.type).sort());
  for (const product of pixelBusGame.products) {
    expect(
      product.importable ||
        publicJobs.some((j) =>
          j.kind === "PRODUCTION"
            ? j.product === product.id
            : j.kind === "COMPOSITE" && j.products.includes(product.id),
        ),
      product.id,
    ).toBe(true);
  }
  expect(methods.find((m) => m.type === levelMake.type)?.batch_type).toBe(levelsMake.type);
});
