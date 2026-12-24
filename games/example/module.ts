// The example game (ADR-0030): the platform's test game and the template for new games. Every platform mechanism has
// at least one declaration here: typed attributes, a single source role that continues its own product (note) and a
// many-role of 2–3 (collection), leaf and orchestrated production with preferences and a target grade, a composite of
// concurrent required children, a MATCHED batch, presets (complete and with `fill`), an exporter that refuses with
// every problem located to its cell, and image generation (art): buy 2 pick 1 through two optional `images.generate`
// children, picking again from bought evidence for free, and a batch of drawings (batch → production →
// images.generate, the three-level tree). 另有一个工具（`tally`，src/server/tools/，ADR-0027 §8）。
import {
  choice,
  defineErrors,
  defineExporter,
  defineGame,
  defineJob,
  definePlayer,
  definePreference,
  definePreset,
  defineProduct,
  evidenceRef,
  itemRef,
  z,
} from "@erp4/sdk";
import { brightest, brightnessOf, CANDIDATE_KEYS, candidatePrompt } from "./src/server/art.ts";
import { exportPinnedNotes, PINNED_NOTES_FORMAT } from "./src/server/exporter.ts";
import { collect, continueNote, outline, tally, writeNotes } from "./src/server/index.ts";
import { TOOLS } from "./src/server/tools/index.ts";

export const EXAMPLE_ERRORS = defineErrors([
  {
    code: "EXAMPLE_SCORES_TOO_HIGH",
    status: null,
    title: "分数合计超过上限",
    hint: "减少分数个数或数值",
    retryable: false,
  },
  {
    code: "EXAMPLE_ART_NOT_DRAWN",
    status: null,
    title: "两张候选图都没买到",
    hint: "看各生图子任务的失败原因；可以重试",
    retryable: true,
  },
]);

export const note = defineProduct({
  id: "note",
  title: "便签",
  description: "一张写着几行字的便签",
  attributes: [
    {
      name: "title",
      title: "标题",
      type: "STRING",
      constraints: { max_length: 40 },
      required: true,
      source: "GIVEN",
      key: true,
    },
    {
      name: "lines",
      title: "行数",
      type: "INTEGER",
      constraints: { min: 1, max: 20 },
      required: true,
      source: "MEASURED",
      key: true,
    },
    {
      name: "mood",
      title: "心情",
      type: "ENUM",
      enum_values: [
        { value: "CALM", title: "平静" },
        { value: "BRIGHT", title: "明快" },
      ],
      required: true,
      source: "GIVEN",
    },
    {
      name: "weight",
      title: "分量",
      type: "DECIMAL",
      constraints: { min: 0 },
      unit: "克",
      required: false,
      source: "MEASURED",
    },
    { name: "pinned", title: "置顶", type: "BOOLEAN", required: false, source: "GIVEN" },
    {
      name: "tags",
      title: "标签",
      type: "LIST",
      item_type: "STRING",
      constraints: { max_items: 5, max_length: 12 },
      required: false,
      source: "GIVEN",
    },
  ],
  title_attribute: "title",
  media: { content: ["text/plain"] },
  // A note may continue an earlier note (a single source role of its own product).
  sources: [{ role: "previous", title: "上一张", product: "note", required: false }],
  validate_content: (content) => (content.byteLength === 0 ? ["便签是空的"] : []),
  default_grades: [
    { id: "long", title: "长便签", groups: [[{ attribute: "lines", op: "RANGE", value: { min: 10 } }]] },
    { id: "bright", title: "明快", groups: [[{ attribute: "mood", op: "EQ", value: "BRIGHT" }]] },
  ],
  appearance: { icon: "FILE_TEXT", color: "CYAN" },
});

/** A collection gathers 2–3 notes (a many-role). */
export const collection = defineProduct({
  id: "collection",
  title: "合集",
  description: "把两到三张便签合成一份",
  attributes: [
    {
      name: "title",
      title: "标题",
      type: "STRING",
      constraints: { max_length: 40 },
      required: true,
      source: "GIVEN",
      key: true,
    },
    {
      name: "count",
      title: "张数",
      type: "INTEGER",
      constraints: { min: 2, max: 3 },
      required: true,
      source: "MEASURED",
    },
  ],
  title_attribute: "title",
  media: { content: ["text/plain"] },
  sources: [{ role: "notes", title: "便签", product: "note", required: true, many: { min: 2, max: 3 } }],
  appearance: { icon: "APPSTORE", color: "PURPLE" },
});

/** A picture bought from the game's image provider (ADR-0019); measured by its brightness. */
export const art = defineProduct({
  id: "art",
  title: "画作",
  description: "按提示词生成的一张图",
  attributes: [
    {
      name: "title",
      title: "标题",
      type: "STRING",
      constraints: { max_length: 40 },
      required: true,
      source: "GIVEN",
      key: true,
    },
    {
      name: "brightness",
      title: "亮度",
      type: "INTEGER",
      constraints: { min: 0, max: 765 },
      required: true,
      source: "MEASURED",
    },
  ],
  title_attribute: "title",
  media: { content: ["image/png"] },
  appearance: { icon: "PICTURE", color: "MAGENTA" },
});

const byLines =
  (direction: 1 | -1) => (candidates: readonly { index: number; attributes: Record<string, unknown> }[]) =>
    [...candidates]
      .sort((a, b) => direction * (Number(b.attributes.lines) - Number(a.attributes.lines)) || a.index - b.index)
      .map((c) => c.index);

export const longest = definePreference({
  id: "longest",
  title: "最长优先",
  description: "行数多的排前面",
  rank: byLines(1),
});

export const shortest = definePreference({
  id: "shortest",
  title: "最短优先",
  description: "行数少的排前面",
  rank: byLines(-1),
});

const Title = z.string().min(1).max(40).meta({ title: "标题" });
const Lines = z.int().min(1).max(20).meta({ title: "行数" });
const Mood = choice({ CALM: "平静", BRIGHT: "明快" });

/** Leaf production: 1–3 notes, optionally continuing an earlier note. */
export const notesWrite = defineJob({
  type: "example.notes_write",
  title: "写便签",
  description: "写 1–3 张便签；给了上一张时接着写",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "note",
  inputs: ["previous"],
  max_items: 3,
  preferences: { allowed: ["longest", "shortest"], default: "longest" },
  recommend: 1,
  params: z.strictObject({
    title: Title,
    lines: Lines,
    mood: Mood.default("CALM").meta({ title: "心情" }),
    count: z.int().min(1).max(3).default(1).meta({ title: "张数" }),
    previous: itemRef("note").optional().meta({ title: "上一张", description: "可选；给了就接着它写" }),
  }),
  timeout_ms: 60_000,
  async execute(ctx, params) {
    const previous = await ctx.readOptionalInput("previous");
    const notes = writeNotes(params);
    return {
      items: notes.map((note) => ({
        attributes: { title: note.title, lines: note.lines, mood: params.mood },
        content: {
          bytes: new TextEncoder().encode(
            previous === null ? note.text : continueNote(new TextDecoder().decode(previous.content), note.text),
          ),
          media_type: "text/plain",
        },
      })),
    };
  },
});

/** Orchestrated production: an outline step, then the note. */
export const notesCompose = defineJob({
  type: "example.notes_compose",
  title: "分步写便签",
  description: "先拟提纲（一个检查点），再写成一张便签",
  kind: "PRODUCTION",
  execution: "ORCHESTRATED",
  child_types: [],
  steps: [{ key: "outline", title: "拟提纲" }],
  flow: [{ key: "outline", title: "拟提纲", kind: "STEP", after: [] }],
  product: "note",
  max_items: 1,
  params: z.strictObject({ title: Title, lines: Lines }),
  timeout_ms: 60_000,
  async run(ctx, params) {
    const rows = await ctx.step("outline", async () => outline(params.title, params.lines));
    return {
      items: [
        {
          attributes: { title: params.title, lines: rows.length, mood: "CALM" },
          content: { bytes: new TextEncoder().encode(rows.join("\n")), media_type: "text/plain" },
        },
      ],
    };
  },
});

/** Leaf production reading a many-role: 2–3 notes into one collection. */
export const notesCollect = defineJob({
  type: "example.notes_collect",
  title: "合成合集",
  description: "按顺序读 2–3 张便签，合成一份合集",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "collection",
  inputs: ["notes"],
  max_items: 1,
  params: z.strictObject({ title: Title, notes: z.array(itemRef("note")).min(2).max(3).meta({ title: "便签" }) }),
  timeout_ms: 60_000,
  async execute(ctx, params) {
    const texts: string[] = [];
    for (const index of params.notes.keys())
      texts.push(new TextDecoder().decode((await ctx.readInput("notes", index)).content));
    return {
      items: [
        {
          attributes: { title: params.title, count: texts.length },
          content: { bytes: new TextEncoder().encode(collect(params.title, texts)), media_type: "text/plain" },
        },
      ],
    };
  },
});

/** Composite: two notes written concurrently, both required; produces nothing itself. */
export const notesMake = defineJob({
  type: "example.notes_make",
  title: "写一对便签",
  description: "同时写一张平静的、一张明快的便签（两个必需子任务）",
  kind: "COMPOSITE",
  products: ["note"],
  execution: "ORCHESTRATED",
  child_types: ["example.notes_write"],
  flow: [
    {
      key: "write",
      title: "并行写便签",
      kind: "CHILD",
      after: [],
      child_types: [notesWrite.type],
      note: "同时写两张，每张都要成功",
    },
  ],
  params: z.strictObject({ title: Title, lines: Lines }),
  result: z.strictObject({ item_ids: z.array(z.string()) }),
  timeout_ms: 120_000,
  async run(ctx, params) {
    await ctx.submitChild(
      "calm",
      "example.notes_write",
      { title: `${params.title}·静`, lines: params.lines },
      { required: true },
    );
    await ctx.submitChild(
      "bright",
      "example.notes_write",
      { title: `${params.title}·明`, lines: params.lines, mood: "BRIGHT" },
      { required: true },
    );
    const { children } = await ctx.awaitChildren(["calm", "bright"]);
    const itemIds = ["calm", "bright"].flatMap((key) => {
      const child = children[key];
      return child?.state === "SUCCEEDED"
        ? (child.result as { items: { item_id: string }[] }).items.map((i) => i.item_id)
        : [];
    });
    return { item_ids: itemIds };
  },
});

/** Batch: one note per title; selects the notes that met the target grade. */
export const notesBatch = defineJob({
  type: "example.notes_batch",
  title: "批量写便签",
  description: "每个标题写一张便签，只选交达到目标档位的",
  kind: "BATCH",
  entry_type: "example.notes_write",
  select: "MATCHED",
  params: z.strictObject({
    titles: z.array(Title).min(1).max(50).meta({ title: "各张标题" }),
    lines: Lines,
    mood: Mood.default("CALM").meta({ title: "心情" }),
  }),
  plan: (params) => params.titles.map((title) => ({ title, lines: params.lines, mood: params.mood })),
});

/** The fixture leaf Job: sums scores in one step (deterministic, no IO). */
export const notesTally = defineJob({
  type: "example.notes_tally",
  title: "合计分数",
  description: "把一组分数加起来；合计超过上限时失败",
  kind: "PLAIN",
  execution: "LEAF",
  params: z.strictObject({ scores: z.array(z.int().min(0).max(1000)).min(1).max(50).meta({ title: "分数" }) }),
  result: z.strictObject({ total: z.int(), summary: z.string() }),
  errors: ["EXAMPLE_SCORES_TOO_HIGH"],
  timeout_ms: 60_000,
  async execute(ctx, params) {
    const result = tally(params.scores);
    if (result.total > 10_000) ctx.fail("EXAMPLE_SCORES_TOO_HIGH", `合计 ${result.total}`);
    ctx.log.info("notes.tallied", { total: result.total });
    return result;
  },
});

const Prompt = z.string().min(1).max(200).meta({ title: "提示词" });
const IMAGE_REQUEST = { size: "1024x1024", quality: "low" } as const;

const artItem = (title: string, png: Uint8Array) => ({
  attributes: { title, brightness: brightnessOf(png) },
  content: { bytes: png, media_type: "image/png" },
});

/** Buy 2 pick 1: two optional image children at once; the brighter image becomes the picture. */
export const artDraw = defineJob({
  type: "example.art_draw",
  title: "画一幅画",
  description: "按提示词同时买两张候选图（两个可选的生图子任务），挑亮的一张入库；一张失败也照样产出",
  kind: "PRODUCTION",
  execution: "ORCHESTRATED",
  child_types: ["images.generate"],
  steps: [{ key: "pick", title: "选出较亮的画" }],
  flow: [
    {
      key: "candidates",
      title: "生成候选图",
      kind: "CHILD",
      child_types: ["images.generate"],
      after: [],
      paid: true,
      note: "两张并行，保留成功的候选",
    },
    { key: "pick", title: "选出较亮的画", kind: "STEP", after: ["candidates"] },
  ],
  product: "art",
  max_items: 1,
  paid: true,
  errors: ["EXAMPLE_ART_NOT_DRAWN", "IMAGE_PURCHASE_HALTED"],
  params: z.strictObject({ title: Title, prompt: Prompt }),
  // Each image child needs one whole provider send (180 s) plus object writes inside this deadline.
  timeout_ms: 900_000,
  async run(ctx, params) {
    for (const key of CANDIDATE_KEYS)
      await ctx.submitChild(
        key,
        "images.generate",
        { prompt: candidatePrompt(params.prompt, key), ...IMAGE_REQUEST },
        { required: false },
      );
    const { children } = await ctx.awaitChildren(CANDIDATE_KEYS);
    const bought = CANDIDATE_KEYS.flatMap((key) => {
      const child = children[key];
      return child?.state === "SUCCEEDED" ? [(child.result as { evidence_id: string }).evidence_id] : [];
    });
    if (bought.length === 0) {
      const codes = CANDIDATE_KEYS.map((key) => {
        const child = children[key];
        return child === undefined || child.state === "SUCCEEDED" ? "?" : child.code;
      });
      const detail = CANDIDATE_KEYS.map((key, i) => `${key} ${codes[i]}`).join("；");
      // Unknown spending or a tripped breaker: say so (not retryable); otherwise a retry may buy again.
      if (codes.some((code) => code === "COST_UNKNOWN" || code === "IMAGE_PURCHASE_HALTED"))
        ctx.fail("IMAGE_PURCHASE_HALTED", detail);
      ctx.fail("EXAMPLE_ART_NOT_DRAWN", detail);
    }
    const picked = await ctx.step("pick", async () => {
      const measured = [];
      for (const id of bought) measured.push({ id, brightness: brightnessOf((await ctx.readEvidence(id)).content) });
      return brightest(measured);
    });
    return { items: [artItem(params.title, (await ctx.readEvidence(picked.id)).content)] };
  },
});

/** Picks again from evidence already bought: free, nothing is generated. */
export const artPick = defineJob({
  type: "example.art_pick",
  title: "凭证据挑图",
  description: "用已买的候选图证据重新入库一幅画（免费，不再买图）",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "art",
  max_items: 1,
  params: z.strictObject({
    title: Title,
    evidence: evidenceRef().meta({ title: "候选图证据" }),
  }),
  timeout_ms: 60_000,
  async execute(ctx, params) {
    return { items: [artItem(params.title, (await ctx.readEvidence(params.evidence)).content)] };
  },
});

/** A batch of drawings: batch → example.art_draw → images.generate (the three-level tree). */
export const artsDraw = defineJob({
  type: "example.arts_draw",
  title: "批量画画",
  description: "每个标题画一幅（每条一个「画一幅画」），产出全部选交",
  kind: "BATCH",
  entry_type: "example.art_draw",
  select: "ALL",
  paid: true,
  params: z.strictObject({
    titles: z.array(Title).min(1).max(50).meta({ title: "各幅标题" }),
    prompt: Prompt,
  }),
  plan: (params) => params.titles.map((title) => ({ title, prompt: `${params.prompt}·${title}` })),
});

export const examplePresets = [
  definePreset({
    key: "calm_note",
    title: "写一张平静的便签",
    description: "三行、平静",
    job_type: "example.notes_write",
    params: { title: "今天", lines: 3, mood: "CALM" },
  }),
  definePreset({
    key: "titled_note",
    title: "按标题写五行便签",
    description: "标题由你填",
    job_type: "example.notes_write",
    params: { lines: 5 },
    fill: ["title"],
  }),
  definePreset({
    key: "long_notes",
    title: "批量写长便签",
    description: "三个标题各写一张十二行的便签，只选交长便签",
    job_type: "example.notes_batch",
    params: { titles: ["一", "二", "三"], lines: 12, target_grade: "long" },
  }),
];

export const pinnedNotesExporter = defineExporter({
  format: PINNED_NOTES_FORMAT,
  title: "置顶便签清单",
  description: "每格都必须是置顶的便签，否则列出全部问题；通过时导出按册序排列的便签标题清单",
  export: exportPinnedNotes,
});

/** Plays and previews a note: its title and line count on a canvas (player/, ADR-0029). */
export const notePlayer = definePlayer({
  id: "note_view",
  title: "便签查看",
  products: ["note"],
  uses: ["PLAY", "PREVIEW"],
  entry: "index.html",
});

export const exampleGame = defineGame({
  id: "example",
  title: "示例游戏",
  products: [note, collection, art],
  jobs: [notesTally, notesWrite, notesCompose, notesCollect, notesMake, notesBatch, artDraw, artPick, artsDraw],
  production_methods: [
    { type: notesWrite.type, batch_type: notesBatch.type },
    { type: notesCompose.type },
    { type: notesCollect.type },
    { type: notesMake.type },
    { type: artDraw.type, batch_type: artsDraw.type },
    { type: artPick.type },
  ],
  presets: examplePresets,
  preferences: [longest, shortest],
  errors: EXAMPLE_ERRORS,
  exporters: [pinnedNotesExporter],
  players: [notePlayer],
  tools: TOOLS,
});
