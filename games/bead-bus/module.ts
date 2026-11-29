// bead-bus (ADR-0030): the platform's real-shaped game, run here with a TEST algorithm (快速、确定、必然可解) so the whole
// chain can be exercised — theme → artwork (paid generation, two candidates) → levels (CPU search on the thread pool)
// → curve allocation → export. The format is `bead-bus-test-level@0`; the real rules, formats and difficulty come after
// M1–M5 (ADR-0030), so product attributes and curve rows here are examples. Players are declared only; they are built
// in F2.
import {
  choice,
  curveAllocator,
  defineErrors,
  defineExporter,
  defineGame,
  defineJob,
  definePlayer,
  defineProduct,
  evidenceRef,
  itemRef,
  type ProducedItem,
  z,
} from "@erp4/sdk";
import {
  artworkItem,
  assessEvidence,
  chooseCandidate,
  exportLevels,
  gridFromPng,
  IMAGE_REQUEST,
  imagePrompt,
  JSON_MEDIA_TYPE,
  LEVELS_FORMAT,
  levelCurve,
  levelFile,
  measuredFacts,
  PNG_MEDIA_TYPE,
  ranked,
  rejectionSummary,
  searchLevels,
  themeFile,
  validateArtworkContent,
  validateLevelContent,
  validateThemeContent,
} from "./src/server/index.ts";
import {
  ART_LIMITS,
  admissionProblems,
  gridStats,
  LEVEL_LIMITS,
  levelRowAt,
  PALETTE,
  SEED_LIMIT,
} from "./src/shared/index.ts";

export const BEAD_BUS_ERRORS = defineErrors([
  {
    code: "BEAD_BUS_NO_CANDIDATE",
    status: null,
    title: "没有买到候选图",
    hint: "两次生图都失败了，查看子任务的失败原因后重试",
    retryable: false,
  },
  {
    code: "BEAD_BUS_CANDIDATES_NOT_ADMITTED",
    status: null,
    title: "候选图都不合格",
    hint: "换一个更简单、色块更分明的主题，或换一个边长",
    retryable: false,
  },
  {
    code: "BEAD_BUS_ARTWORK_INVALID",
    status: null,
    title: "画作不能用来出关",
    hint: "画作须是调色板颜色的 PNG 并通过准入；用「生成画作」重做",
    retryable: false,
  },
  {
    code: "BEAD_BUS_ARTWORK_SIZE_MISMATCH",
    status: null,
    title: "画作尺寸与曲线行不符",
    hint: "按该关序的曲线行要求的边长重新生成画作，或换一个关序",
    retryable: false,
  },
  {
    code: "BEAD_BUS_LEVEL_NOT_PRODUCED",
    status: null,
    title: "没有出成达标的关卡",
    hint: "提高候选数，或换一个种子",
    retryable: false,
  },
] as const);
const ERROR_CODES = BEAD_BUS_ERRORS.map((e) => e.code);

// ---- Products ----------------------------------------------------------------------------------------------------

const THEME_MAX = 40;
const TITLE_MAX = 60;

export const theme = defineProduct({
  id: "theme",
  title: "主题",
  description: "一个画作主题：中文名与用于生图的英文名",
  attributes: [
    {
      name: "theme",
      title: "主题",
      type: "STRING",
      constraints: { min_length: 1, max_length: THEME_MAX },
      required: true,
      source: "GIVEN",
      key: true,
    },
    {
      name: "theme_en",
      title: "英文名",
      type: "STRING",
      constraints: { min_length: 1, max_length: 80 },
      required: true,
      source: "GIVEN",
    },
  ],
  title_attribute: "theme",
  media: { content: [JSON_MEDIA_TYPE] },
  validate_content: validateThemeContent,
  appearance: { icon: "FILE_TEXT", color: "CYAN" },
});

export const artwork = defineProduct({
  id: "artwork",
  title: "画作",
  description: "调色板像素画：一像素一颗珠子，透明为空格",
  attributes: [
    {
      name: "title",
      title: "名称",
      type: "STRING",
      constraints: { min_length: 1, max_length: THEME_MAX },
      required: true,
      source: "GIVEN",
    },
    {
      name: "width",
      title: "宽",
      type: "INTEGER",
      constraints: { min: ART_LIMITS.minSide, max: ART_LIMITS.maxSide },
      unit: "格",
      required: true,
      source: "MEASURED",
      key: true,
    },
    {
      name: "height",
      title: "高",
      type: "INTEGER",
      constraints: { min: ART_LIMITS.minSide, max: ART_LIMITS.maxSide },
      unit: "格",
      required: true,
      source: "MEASURED",
      key: true,
    },
    {
      name: "colors",
      title: "颜色数",
      type: "INTEGER",
      constraints: { min: ART_LIMITS.minColors, max: ART_LIMITS.maxColors },
      required: true,
      source: "MEASURED",
      key: true,
    },
    {
      name: "beads",
      title: "珠子数",
      type: "INTEGER",
      constraints: { min: 1, max: ART_LIMITS.maxSide ** 2 },
      required: true,
      source: "MEASURED",
    },
  ],
  title_attribute: "title",
  media: { content: [PNG_MEDIA_TYPE] },
  sources: [{ role: "theme", title: "主题", product: "theme", required: true }],
  validate_content: validateArtworkContent,
  appearance: { icon: "PICTURE", color: "MAGENTA" },
});

const measured = (name: string, title: string, min: number, max: number, key = false) =>
  ({
    name,
    title,
    type: "INTEGER",
    constraints: { min, max },
    required: true,
    source: "MEASURED",
    ...(key ? { key: true } : {}),
  }) as const;

export const level = defineProduct({
  id: "level",
  title: "关卡",
  description: "一关测试关卡：画作的珠子、车与一条获胜见证",
  attributes: [
    {
      name: "title",
      title: "名称",
      type: "STRING",
      constraints: { min_length: 1, max_length: TITLE_MAX },
      required: true,
      source: "GIVEN",
    },
    {
      name: "curve_key",
      title: "曲线行",
      type: "STRING",
      constraints: { min_length: 1, max_length: 40 },
      required: true,
      source: "GIVEN",
      key: true,
    },
    measured("width", "宽", 1, LEVEL_LIMITS.maxSide, true),
    measured("height", "高", 1, LEVEL_LIMITS.maxSide, true),
    measured("colors", "颜色数", 1, PALETTE.length),
    measured("cars", "车数", 1, LEVEL_LIMITS.maxSide ** 2, true),
    measured("columns", "列数", 1, LEVEL_LIMITS.maxColumns),
    measured("beads", "珠子数", 1, LEVEL_LIMITS.maxSide ** 2),
    measured("seed", "关卡种子", 0, SEED_LIMIT - 1),
    measured("ticks", "通关刻数", 1, 1_000_000),
    measured("peak_dock", "停车位峰值", 1, LEVEL_LIMITS.maxDock),
    {
      name: "rank",
      title: "名次",
      type: "INTEGER",
      constraints: { min: 1, max: 5 },
      required: true,
      source: "GIVEN",
      key: true,
    },
  ],
  title_attribute: "title",
  media: { content: [JSON_MEDIA_TYPE] },
  sources: [{ role: "artwork", title: "画作", product: "artwork", required: true }],
  validate_content: validateLevelContent,
  appearance: { icon: "CAR", color: "ORANGE" },
});

// ---- Jobs --------------------------------------------------------------------------------------------------------

const seedParam = z
  .int()
  .min(0)
  .max(SEED_LIMIT - 1);
const sideParam = z
  .int()
  .min(ART_LIMITS.minSide)
  .max(ART_LIMITS.maxSide)
  .default(12)
  .meta({ title: "边长（格）", description: "画作每边的珠子数" });
const themeParam = itemRef("theme").meta({ title: "主题" });
const artworkParam = itemRef("artwork").meta({ title: "画作" });
const CANDIDATE_KEYS = ["candidate_1", "candidate_2"] as const;

export const recordTheme = defineJob({
  type: "theme.record",
  title: "登记主题",
  description: "登记一个画作主题（免费）",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "theme",
  max_items: 1,
  params: z.strictObject({
    theme: z.string().min(1).max(THEME_MAX).meta({ title: "主题" }),
    theme_en: z.string().min(1).max(80).meta({ title: "英文名", description: "用于生图提示词" }),
  }),
  timeout_ms: 60_000,
  async execute(_ctx, params) {
    return {
      items: [
        {
          attributes: { theme: params.theme, theme_en: params.theme_en },
          content: themeFile(params.theme, params.theme_en),
        },
      ],
    };
  },
});

export const generateArt = defineJob({
  type: "art.generate",
  title: "生成画作",
  description: "买 2 张候选图（两个可选的生图子任务），像素化并准入，把最好的一张入库；一张都没买到或都不合格则失败。",
  kind: "PRODUCTION",
  execution: "ORCHESTRATED",
  product: "artwork",
  inputs: ["theme"],
  max_items: 1,
  child_types: ["images.generate"],
  paid: true,
  errors: ERROR_CODES.filter((c) => c === "BEAD_BUS_NO_CANDIDATE" || c === "BEAD_BUS_CANDIDATES_NOT_ADMITTED"),
  params: z.strictObject({ theme: themeParam, side: sideParam }),
  timeout_ms: 600_000,
  async run(ctx, params) {
    const input = await ctx.readInput("theme");
    const prompt = imagePrompt(String(input.attributes.theme_en));
    for (const key of CANDIDATE_KEYS)
      await ctx.submitChild(key, "images.generate", { prompt, ...IMAGE_REQUEST }, { required: false });
    const { children } = await ctx.awaitChildren(CANDIDATE_KEYS);
    const evidenceIds = CANDIDATE_KEYS.flatMap((key) => {
      const child = children[key];
      if (child?.state !== "SUCCEEDED") return [];
      const evidenceId = (child.result as { evidence_id?: unknown }).evidence_id;
      if (typeof evidenceId !== "string") throw new Error(`images.generate child ${key} returned no evidence_id`);
      return [evidenceId];
    });
    if (evidenceIds.length === 0) ctx.fail("BEAD_BUS_NO_CANDIDATE");
    const assessed = await ctx.step("assess", async () => {
      const candidates = await assessEvidence(ctx, evidenceIds, params.side);
      return { candidates, chosen: chooseCandidate(candidates) };
    });
    const grid = assessed.chosen === null ? null : assessed.candidates[assessed.chosen]?.grid;
    if (grid === null || grid === undefined)
      return ctx.fail("BEAD_BUS_CANDIDATES_NOT_ADMITTED", rejectionSummary(assessed.candidates));
    return { items: [artworkItem(String(input.attributes.theme), grid)] };
  },
});

export const selectArt = defineJob({
  type: "art.select",
  title: "重选画作",
  description: "凭已买的候选图证据重新挑选、像素化并入库（免费，不再买图）。",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "artwork",
  inputs: ["theme"],
  max_items: 1,
  errors: ERROR_CODES.filter((c) => c === "BEAD_BUS_CANDIDATES_NOT_ADMITTED"),
  params: z.strictObject({
    theme: themeParam,
    evidence: z.array(evidenceRef()).min(1).max(2).meta({ title: "候选图证据" }),
    side: sideParam,
  }),
  timeout_ms: 120_000,
  async execute(ctx, params) {
    const input = await ctx.readInput("theme");
    const candidates = await assessEvidence(ctx, params.evidence, params.side);
    const chosen = chooseCandidate(candidates);
    const grid = chosen === null ? null : candidates[chosen]?.grid;
    if (grid === null || grid === undefined)
      return ctx.fail("BEAD_BUS_CANDIDATES_NOT_ADMITTED", rejectionSummary(candidates));
    return { items: [artworkItem(String(input.attributes.theme), grid)] };
  },
});

const searchProfile = choice({ serial: "串行", parallel: "并行" });
const PARALLEL = { serial: 1, parallel: 4 } as const;

export const makeLevel = defineJob({
  type: "level.make",
  title: "出关",
  description: "按关序对应的曲线行，用测试算法从画作出 1–5 个必然可解的候选关卡，按名次推荐。",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "level",
  inputs: ["artwork"],
  max_items: 5,
  preferences: { allowed: [ranked.id], default: ranked.id },
  recommend: 1,
  errors: ERROR_CODES.filter((c) => c !== "BEAD_BUS_NO_CANDIDATE" && c !== "BEAD_BUS_CANDIDATES_NOT_ADMITTED"),
  params: z.strictObject({
    artwork: artworkParam,
    position: z.int().min(1).max(99).meta({ title: "关序", description: "册里的第几关，决定曲线行" }),
    seed: seedParam.optional().meta({ title: "种子", description: "不填则取任务自带的种子" }),
    candidates: z.int().min(1).max(64).default(16).meta({ title: "候选数", description: "最多评估多少个候选" }),
    count: z.int().min(1).max(5).default(3).meta({ title: "产出数", description: "最多留下几个达标的关卡" }),
    search_profile: searchProfile
      .default("parallel")
      .meta({ title: "搜索方式", description: "只影响速度，不影响结果" }),
  }),
  timeout_ms: 120_000,
  async execute(ctx, params) {
    const input = await ctx.readInput("artwork");
    const read = gridFromPng(input.content);
    if ("problems" in read) return ctx.fail("BEAD_BUS_ARTWORK_INVALID", read.problems.join("；"));
    const admission = admissionProblems(read.grid);
    if (admission.length > 0) return ctx.fail("BEAD_BUS_ARTWORK_INVALID", admission.map((p) => p.message).join("；"));
    const row = levelRowAt(params.position - 1);
    const art = gridStats(read.grid);
    if (art.width < row.side.min || art.width > row.side.max || art.height < row.side.min || art.height > row.side.max)
      return ctx.fail(
        "BEAD_BUS_ARTWORK_SIZE_MISMATCH",
        `画作 ${art.width}×${art.height}，曲线行 ${row.key} 要求每边 ${row.side.min}–${row.side.max}`,
      );
    const found = await searchLevels(
      (task, taskInput) => ctx.compute(task, taskInput),
      {
        grid: read.grid,
        rowKey: row.key,
        baseSeed: params.seed ?? ctx.seed(),
        budget: params.candidates,
        want: params.count,
        parallel: PARALLEL[params.search_profile],
      },
      (done, total) => ctx.progress(done, total),
    );
    // Best first: busier dock, then the earlier candidate; only levels that meet the row are kept.
    const kept = found
      .filter((c) => c.meets)
      .sort((a, b) => b.stats.peakDock - a.stats.peakDock || a.index - b.index)
      .slice(0, params.count);
    if (kept.length === 0) return ctx.fail("BEAD_BUS_LEVEL_NOT_PRODUCED", `评估了 ${found.length} 个候选，没有达标的`);
    const title = `${String(input.attributes.title)}·第 ${params.position} 关`;
    const items: ProducedItem[] = kept.map((c, i) => ({
      attributes: { title, curve_key: row.key, rank: i + 1, ...measuredFacts(c.level, c.stats) },
      content: levelFile(c.level),
    }));
    return { items };
  },
});

export const makeLevels = defineJob({
  type: "levels.make",
  title: "批量出关",
  description: "按清单为多张画作各出关（每条一个「出关」），产出全部入库。",
  kind: "BATCH",
  entry_type: "level.make",
  select: "ALL",
  params: z.strictObject({
    entries: z
      .array(
        z.strictObject({
          artwork: artworkParam,
          position: z.int().min(1).max(99).meta({ title: "关序" }),
          seed: seedParam.optional().meta({ title: "种子" }),
        }),
      )
      .min(1)
      .max(20)
      .meta({ title: "各关" }),
    candidates: z.int().min(1).max(64).default(16).meta({ title: "候选数" }),
    count: z.int().min(1).max(5).default(3).meta({ title: "每关产出数" }),
  }),
  plan: (params) =>
    params.entries.map((entry) => ({
      artwork: entry.artwork,
      position: entry.position,
      ...(entry.seed === undefined ? {} : { seed: entry.seed }),
      candidates: params.candidates,
      count: params.count,
    })),
});

// ---- Allocation, export, players ---------------------------------------------------------------------------------

export const levelCurveAllocator = curveAllocator({
  id: "level_curve",
  title: "难度曲线",
  description: "册里第 k 关取为曲线第 k 行做的关卡（达标优先、再推荐、再最新），不重复用件；缺货留空并写明是哪一行",
  curve: levelCurve,
  default: true,
});

export const levelsExporter = defineExporter({
  format: LEVELS_FORMAT,
  title: "关卡交付包",
  description:
    "核对每格都是为对应曲线行做的有效关卡（获胜见证成立、属性与内容一致、不重复），否则列出全部问题；通过时导出清单、逐关文件与一致性向量",
  curves: [levelCurve],
  export: exportLevels,
});

export const levelPlayer = definePlayer({
  id: "level_play",
  title: "关卡试玩",
  products: ["level"],
  uses: ["PLAY"],
  entry: "level.html",
});

export const levelPreviewPlayer = definePlayer({
  id: "level_preview",
  title: "关卡预览",
  products: ["level"],
  uses: ["PREVIEW"],
  entry: "level-preview.html",
});

export const artworkPlayer = definePlayer({
  id: "artwork_view",
  title: "画作查看",
  products: ["artwork"],
  uses: ["PREVIEW"],
  entry: "artwork.html",
});

export const beadBusGame = defineGame({
  id: "bead-bus",
  title: "珠车",
  errorPrefix: "BEAD_BUS",
  products: [theme, artwork, level],
  jobs: [recordTheme, generateArt, selectArt, makeLevel, makeLevels],
  preferences: [ranked],
  allocators: [levelCurveAllocator],
  exporters: [levelsExporter],
  players: [levelPlayer, levelPreviewPlayer, artworkPlayer],
  errors: BEAD_BUS_ERRORS,
});
