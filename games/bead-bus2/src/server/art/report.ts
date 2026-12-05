// 画作报告（B2-0005 §4，ADR-0023 §2，`ReportDocument`）：结论常显——准入的「验收项 / 要求 / 实际 / 判定」表与来源一行；
// 其后按出图链路一步一节（① 抽签 → ② 写画面 → ③ 拼提示词 → ④ 生图与取景 → ⑤ 切格 → ⑥ 合并与点缀 → ⑦ 补纹路 →
// ⑧ 画面指标 → ⑨ 挑选 → ⑩ 评审 · 可读性），每节默认收起、标题后跟这一步的结果：件详情里每步一行、原地展开，报告整页全部展开。
// 能用图讲清楚的只给图、不再附表和文字（用户 2026-12-04「能用 echarts 讲清楚的,就省略表格和文字」）：切格、颜色构成、
// 挑选与可读性是图；查值用的明细（合并、写画面原样）在步里再收一层。没发生的步写明原因、不省略节；报告里不出现英文键
// （模型名、抽到的词与英文描述是原文）。
import { type ProducedFile, REPORT_MEDIA_TYPE, type ReportBlock, type ReportDocument } from "@erp4/sdk";
import { pictureReadings } from "../../shared/features/index.ts";
import { paletteColor } from "../../shared/palette.ts";
import { type ChartBlock, percent, type TableBlock } from "../make/report-format.ts";
import { PAIRING_KINDS } from "../vocab.ts";
import { BACKDROP_CANDIDATES, BACKDROP_LAYOUT_TITLES, type Backdrop, backdropSummary } from "./backdrop.ts";
import { assessPicture, PICTURE_KEYS, type PictureAssessment, type PictureKey } from "./picture/index.ts";
import type { Assessment } from "./pipeline.ts";
import type { Draw, Picture } from "./prompt/picture.ts";
import { isReadable, type Readability, type ReadabilityReading, type ScoredLabel, TOP_LABELS } from "./review/index.ts";
import type { ArtSize } from "./sizes.ts";
import { textureOf } from "./texture.ts";

/** 写画面子 Job：模型、推理强度、用量与输出原样。 */
export interface WriteRecord {
  readonly model: string;
  readonly reasoning_effort: string;
  readonly usage: {
    readonly input_tokens: number;
    readonly cached_input_tokens: number;
    readonly output_tokens: number;
    readonly reasoning_tokens: number;
  } | null;
  readonly output: unknown;
}

/** 一张画作的提示词：版本、数据版本、抽签（手写为 null）、写画面（手写为 null）、画面与最终提示词。 */
export interface PromptRecord {
  readonly version: number;
  readonly vocab_version: string;
  /** 种子：决定抽签与（不填色数时的）色数。 */
  readonly seed: number;
  /** 提示词颜色数 P（R43）。 */
  readonly colors: number;
  /** 用户的补充要求（交给写画面模型）；没给或手写时为 null。 */
  readonly brief: string | null;
  readonly draw: Draw | null;
  readonly write: WriteRecord | null;
  readonly picture: Picture;
  readonly prompt: string;
}

export interface CandidateReport {
  /** 候选名，如「候选 1」。 */
  readonly name: string;
  /** 证据 id。 */
  readonly evidence_id: string;
  /** 生图模型；凭证据重选时不知道，为 null。 */
  readonly model: string | null;
  readonly assessment: Assessment;
  /** 可读性读数（B2-0005 §3.12）；没开开关、未准入或凭证据重选时为 null。 */
  /** 评审读数；没开可读性或未准入为 null。 */
  readonly readability: ReadabilityReading | null;
}

type Chosen = NonNullable<Assessment["chosen"]>;

const round2 = (v: number) => Math.round(v * 100) / 100;
const colorName = (key: string) => `${paletteColor(key).title}（${key}）`;
const shiftText = ([dx, dy]: readonly [number, number]) =>
  dx === 0 && dy === 0 ? "不平移" : `横 ${dx > 0 ? "+" : ""}${dx}/3 格、纵 ${dy > 0 ? "+" : ""}${dy}/3 格`;
const colorsOf = (c: Chosen) => new Set(c.grid.rows.join("").replaceAll(".", "")).size;
const orDash = (v: number | string | null | undefined) => (v === null || v === undefined ? "—" : v);

/** 链路的一步：默认收起，标题后跟一行结果（ADR-0023 §2）。 */
const step = (title: string, summary: string, blocks: readonly ReportBlock[]): ReportBlock => ({
  kind: "SECTION",
  title,
  summary,
  collapsed: true,
  blocks,
});

/** 步里再收一层的查值内容（原样输出、逐项明细）。 */
const fold = (title: string, blocks: readonly ReportBlock[]): ReportBlock => ({
  kind: "SECTION",
  title,
  collapsed: true,
  blocks,
});

// ─── 结论 ───

function conclusion(
  size: ArtSize,
  candidates: readonly CandidateReport[],
  chosen: number,
  prompt: PromptRecord | null,
  picture: PictureAssessment,
): ReportBlock {
  const pick = candidates[chosen] as CandidateReport;
  const source = [
    prompt === null ? "提示词：无（凭证据重选）" : `提示词：第 ${prompt.version} 版`,
    `写画面模型：${orDash(prompt?.write?.model)}`,
    `生图模型：${orDash(pick.model)}`,
  ];
  return {
    kind: "SECTION",
    title: "结论",
    blocks: [
      {
        kind: "TABLE",
        title: `尺寸「${size.title}」（${size.composition === "SUBJECT" ? "单主体留空" : "铺满，程序补纹路"}） · 准入通过 · 选用${pick.name}`,
        columns: [
          { key: "metric", label: "验收项" },
          { key: "requirement", label: "要求" },
          { key: "actual", label: "实际" },
          { key: "verdict", label: "判定" },
        ],
        rows: [
          ...pick.assessment.checks.map((c) => ({
            metric: c.title,
            requirement: c.expected,
            actual: c.actual,
            verdict: c.ok ? "通过" : "不通过",
          })),
          pictureRow(picture),
          ...(pick.readability === null ? [] : [readabilityRow(pick.readability)]),
        ],
      },
      { kind: "LIST", entries: [source.join("；")] },
    ],
  };
}

// ─── ① 抽签 · ② 写画面 · ③ 拼提示词 ───

const kindTitle = (kind: keyof typeof PAIRING_KINDS) => PAIRING_KINDS[kind];

function drawStep(prompt: PromptRecord | null): ReportBlock {
  if (prompt === null) return step("① 抽签", "凭证据重选，不知道原画面", []);
  if (prompt.draw === null) return step("① 抽签", "手写画面，不抽签", []);
  const { picture, draw } = prompt;
  const mark = (word: string, chosen: string | null) => (word === chosen ? "（选中）" : "");
  return step(
    "① 抽签",
    `种子 ${prompt.seed}；选中 ${picture.character} + ${picture.pairing}（${kindTitle(picture.kind ?? "object")}）`,
    [
      {
        kind: "LIST",
        title: "抽到的角色（池 → 角色）",
        entries: draw.characters.map((c) => `${c.pool} → ${c.word}${mark(c.word, picture.character)}`),
      },
      {
        kind: "LIST",
        title: "抽到的搭配（类型 → 搭配）",
        entries: draw.pairings.map((p) => `${kindTitle(p.kind)} → ${p.word}${mark(p.word, picture.pairing)}`),
      },
    ],
  );
}

const usageLine = (w: WriteRecord) =>
  w.usage === null
    ? `${w.model}，推理 ${w.reasoning_effort}`
    : `${w.model}，推理 ${w.reasoning_effort}，输入 ${w.usage.input_tokens} / 输出 ${w.usage.output_tokens} token`;

function writeStep(prompt: PromptRecord | null): ReportBlock {
  if (prompt === null) return step("② 写画面", "凭证据重选，不知道原画面", []);
  const { picture } = prompt;
  const entries = [
    ...(prompt.brief === null ? [] : [`补充要求：${prompt.brief}`]),
    `名称：${picture.title}`,
    ...(picture.story_zh === null ? [] : [`小故事：${picture.story_zh}`]),
    `英文主体：${picture.subject_en}`,
    ...(picture.scene_en === null ? [] : [`英文其余部分：${picture.scene_en}`]),
  ];
  if (prompt.write === null) return step("② 写画面", "手写，没有调用文本模型", [{ kind: "LIST", entries }]);
  return step("② 写画面", usageLine(prompt.write), [
    { kind: "LIST", entries },
    fold("写画面 JSON 原样", [{ kind: "LIST", entries: [JSON.stringify(prompt.write.output)] }]),
  ]);
}

function promptStep(prompt: PromptRecord | null): ReportBlock {
  if (prompt === null) return step("③ 拼提示词", "凭证据重选，不知道原提示词", []);
  return step("③ 拼提示词", `第 ${prompt.version} 版，${prompt.colors} 色，${prompt.prompt.length} 字符`, [
    {
      kind: "LIST",
      title: "最终提示词（代码拼成：构图、颜色数与色卡、英文描述原文、设定与禁画项）",
      entries: [prompt.prompt],
    },
  ]);
}

// ─── ④ 生图与取景 · ⑤ 切格 · ⑥ 合并与点缀 ───

function imageStep(candidates: readonly CandidateReport[]): ReportBlock {
  const models = [...new Set(candidates.map((c) => c.model ?? "未知（凭证据重选）"))].join("、");
  const frameRule = "前景包围盒扩到预设宽高比";
  return step("④ 生图与取景", `${candidates.length} 张，${models}；取景：${frameRule}`, [
    {
      kind: "TABLE",
      columns: [
        { key: "name", label: "候选" },
        { key: "model", label: "生图模型" },
        { key: "background", label: "四边主导色" },
        { key: "purity", label: "边缘同色比例" },
        { key: "share", label: "前景占比" },
        { key: "excluded", label: "不参与映射的近背景色" },
        { key: "frame", label: "取景（像素）" },
        { key: "evidence", label: "证据" },
      ],
      rows: candidates.map(({ name, model, evidence_id, assessment: a }) => ({
        name,
        model: orDash(model),
        background: a.background === null ? "—" : (a.background.hex ?? "透明"),
        purity: a.background === null ? "—" : percent(a.background.purity),
        share: a.subject_share === null ? "—" : percent(a.subject_share),
        excluded: a.excluded.length === 0 ? "无" : a.excluded.map(colorName).join("、"),
        frame:
          a.frame === null
            ? "—"
            : `${round2(a.frame.w)}×${round2(a.frame.h)}，左上 (${round2(a.frame.x)}, ${round2(a.frame.y)})`,
        evidence: evidence_id,
      })),
    },
  ]);
}

/** 切格的类别名：亚格平移（横, 纵），单位 1/3 格。 */
const shiftKey = ([dx, dy]: readonly [number, number]) => `${dx > 0 ? "+" : ""}${dx}, ${dy > 0 ? "+" : ""}${dy}`;

/** 没切出网格或不准入的候选：图画不出来，逐张写明原因。 */
const problemList = (candidates: readonly CandidateReport[]): ReportBlock[] => {
  const failed = candidates.filter((c) => c.assessment.chosen === null);
  return failed.length === 0
    ? []
    : [
        {
          kind: "LIST",
          title: "没有切出网格的候选",
          entries: failed.map((c) => `${c.name}：${c.assessment.problems.join("；") || "无可用切法"}`),
        },
      ];
};

/** ⑤ 切格：选中候选 9 种亚格平移的像素一致率，选用的那种高亮。 */
function cutChart(pick: CandidateReport): ChartBlock {
  const a = pick.assessment;
  const c = a.chosen as Chosen;
  const isChosen = (shift: readonly [number, number]) => shift[0] === c.shift[0] && shift[1] === c.shift[1];
  const point = (cut: (typeof a.cuts)[number]) => ({
    x: shiftKey(cut.shift),
    y: cut.agreement,
    note: `${shiftText(cut.shift)}，量化后 ${cut.colors} 色`,
  });
  const best = a.cuts.find((x) => isChosen(x.shift));
  return {
    kind: "CHART",
    title: `${pick.name}：各切法的像素一致率`,
    summary: `选用「${shiftText(c.shift)}」，一致率 ${best === undefined ? "—" : percent(best.agreement)}，是 ${a.cuts.length} 种切法里最高的`,
    x: {
      title: "亚格平移（横, 纵；单位 1/3 格）",
      scale: "CATEGORY",
      categories: a.cuts.map((x) => shiftKey(x.shift)),
    },
    y: { title: "像素一致率", scale: "PERCENT" },
    series: [
      { name: "其他切法", mark: "BAR", points: a.cuts.filter((x) => !isChosen(x.shift)).map(point) },
      { name: "选用", mark: "BAR", emphasis: "HIGHLIGHT", points: a.cuts.filter((x) => isChosen(x.shift)).map(point) },
    ],
  };
}

function cutStep(candidates: readonly CandidateReport[], chosen: number): ReportBlock {
  const pick = candidates[chosen] as CandidateReport;
  const picked = pick.assessment;
  const pc = picked.chosen as Chosen;
  const agreements = picked.cuts.map((c) => c.agreement);
  const summary = `选用切法「${shiftText(pc.shift)}」，像素一致率 ${percent(Math.max(...agreements))}（${picked.cuts.length} 种切法 ${percent(Math.min(...agreements))}–${percent(Math.max(...agreements))}），量化后 ${pc.quantized_colors} 色`;
  return step("⑤ 切格", summary, [cutChart(pick), ...problemList(candidates)]);
}

function mergeLine(size: ArtSize, c: Chosen): string {
  if (c.merges.length === 0) return `量化后 ${c.quantized_colors} 色，未超上限 ${size.colors.max}，无需合并`;
  const last = c.merges.at(-1) as Chosen["merges"][number];
  return `合并 ${c.merges.length} 次：${c.quantized_colors} → ${last.colors} 色`;
}

/** ⑥ 颜色构成：选中网格每种颜色的珠子数，从多到少；少于 Smax 的是点缀色（单辆车），另色标出。 */
function compositionChart(size: ArtSize, c: Chosen): ChartBlock {
  const counts = new Map<string, number>();
  for (const ch of c.grid.rows.join("")) if (ch !== ".") counts.set(ch, (counts.get(ch) ?? 0) + 1);
  const ranked = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const point = ([key, beads]: [string, number]) => ({ x: colorName(key), y: beads, note: paletteColor(key).hex });
  const accents = ranked.filter(([, beads]) => beads < size.smax);
  return {
    kind: "CHART",
    title: "颜色构成",
    summary: `${ranked.length} 色；${accents.length === 0 ? "没有点缀色" : `点缀色 ${accents.length} 种（少于 ${size.smax} 珠，各装一辆车）：${accents.map(([k]) => paletteColor(k).title).join("、")}`}`,
    x: { title: "颜色", scale: "CATEGORY", categories: ranked.map(([key]) => colorName(key)) },
    y: { title: "珠子数", scale: "NUMBER", min: 0 },
    series: [
      { name: "主色", mark: "BAR", points: ranked.filter(([, b]) => b >= size.smax).map(point) },
      { name: "点缀色", mark: "BAR", emphasis: "HIGHLIGHT", points: accents.map(point) },
    ].filter((x) => x.points.length > 0) as ChartBlock["series"],
    rules: [{ axis: "Y", at: size.smax, name: `一车容量 Smax = ${size.smax}` }],
  };
}

/** 颜色合并的查值明细（收起）：并掉哪色、并入哪色、代价与合并后的保真。 */
function mergeTable(c: Chosen): TableBlock {
  return {
    kind: "TABLE",
    columns: [
      { key: "from", label: "并掉" },
      { key: "into", label: "并入" },
      { key: "delta", label: "色差" },
      { key: "r", label: "接触率" },
      { key: "cost", label: "代价" },
      { key: "changed", label: "改动格数" },
      { key: "colors", label: "合并后颜色数" },
      { key: "fidelity", label: "逐格保真" },
    ],
    rows: c.merges.map((m) => ({
      from: colorName(m.from),
      into: colorName(m.into),
      delta: round2(m.deltaE),
      r: round2(m.r),
      cost: round2(m.cost),
      changed: m.changedCells,
      colors: m.colors,
      fidelity: percent(m.fidelity),
    })),
  };
}

function mergeStep(size: ArtSize, candidates: readonly CandidateReport[], chosen: number): ReportBlock {
  const pc = (candidates[chosen] as CandidateReport).assessment.chosen as Chosen;
  const summary = `${mergeLine(size, pc)}；点缀色 ${pc.accents.length} 种；保真分 ${percent(pc.fidelity)}`;
  return step("⑥ 合并与点缀", summary, [
    compositionChart(size, pc),
    ...(pc.merges.length === 0 ? [] : [fold("颜色合并明细（色差 × 边界惩罚）", [mergeTable(pc)])]),
  ]);
}

// ─── 可读性（B2-0005 §3.12） ───

/** 可读性的读数文字：「第 k / n 名，概率 p」。 */
const readabilityText = (r: Readability) => `第 ${r.rank} / ${r.labels} 名，概率 ${percent(r.probability)}`;

/** 没测成的原因：常见失败码给出中文说明，其余原样写失败码。 */
const unmeasuredText = (code: string) =>
  code === "IMAGE_MATCHER_UNAVAILABLE" ? "本机没有图文匹配模型（运行 ./run.sh models）" : `子 Job 失败 ${code}`;

const readabilityVerdict = (r: ReadabilityReading) =>
  r.status === "UNMEASURED" ? "未测" : isReadable(r) ? "认得出" : "存疑";

/** 一张候选的可读性一句话（挑选图的悬停说明）。 */
const readabilityNote = (r: ReadabilityReading | null) =>
  r === null
    ? "可读性：没有评审"
    : r.status === "UNMEASURED"
      ? `可读性：未测（${unmeasuredText(r.reason)}）`
      : `可读性：${readabilityVerdict(r)}，${readabilityText(r)}`;

/** 结论表的可读性行：评审读数，只记录；不参与准入与挑选。模型名在 ⑩ 的图里悬停可见。 */
const readabilityRow = (r: ReadabilityReading) => ({
  metric: "可读性（评审，只记录）",
  requirement: "真题材在通用干扰题材里排第 1",
  actual: r.status === "UNMEASURED" ? unmeasuredText(r.reason) : readabilityText(r),
  verdict: readabilityVerdict(r),
});

// ─── ⑦ 补纹路 ───

/** ⑦ 补纹路：按观感分从好到差量过的纹路候选的画面损失，选用的高亮；悬停看纹路参数与观感分。 */
function backdropChart(b: Backdrop): ChartBlock {
  const point = (c: Backdrop["tried"][number], i: number) => ({
    x: i + 1,
    y: c.loss,
    note: `候选 ${c.n + 1}：${backdropSummary(c.params)}，纹路色 ${c.params.colors.map(colorName).join("、")}；观感分 ${c.look}；${c.hit ? "命中" : "未命中"}`,
  });
  const points = b.tried.map(point);
  const chosen = b.tried.findIndex((c) => c.n === b.chosen);
  return {
    kind: "CHART",
    title: "量过的纹路候选",
    summary: `按观感分从好到差逐个量，${b.picture.hit ? `第 ${chosen + 1} 个命中即停` : `${b.tried.length} 个都没命中，取损失最小的`}；颜色数合格的候选 ${b.valid} / ${BACKDROP_CANDIDATES} 个`,
    x: { title: "量的先后", scale: "NUMBER", min: 1, max: Math.max(2, b.tried.length) },
    y: { title: "画面损失", scale: "NUMBER", min: 0 },
    series: [
      { name: "其他", mark: "POINT", points: points.filter((_, i) => i !== chosen) },
      { name: "选用", mark: "POINT", emphasis: "HIGHLIGHT", points: [points[chosen] as (typeof points)[number]] },
    ].filter((x) => x.points.length > 0) as ChartBlock["series"],
  };
}

/** 查值明细：选用纹路的参数，与前景自己的读数（纹路珠会稀释整张画的最大块占比与孤点率，前景单独看）。 */
function backdropTable(b: Backdrop, c: Chosen, size: ArtSize): TableBlock {
  const fg = pictureReadings(c.foreground, size.smax);
  const p = b.params;
  return {
    kind: "TABLE",
    title: `纹路第 ${b.version} 版`,
    columns: [
      { key: "item", label: "项" },
      { key: "value", label: "值" },
    ],
    rows: [
      { item: "排布", value: BACKDROP_LAYOUT_TITLES[p.layout] },
      { item: "块边长", value: `${p.block} 格` },
      { item: "纹路色", value: p.colors.map(colorName).join("、") },
      { item: "行错位 · 偏移", value: `${p.shift} · (${p.offset[0]}, ${p.offset[1]})` },
      { item: "描边", value: p.outline ? "开（前景最深色）" : "关" },
      { item: "前景最大块占比", value: percent(fg.topRegion) },
      { item: "前景孤点率", value: percent(fg.noise) },
    ],
  };
}

function backdropStep(size: ArtSize, c: Chosen): ReportBlock {
  if (size.composition === "SUBJECT") return step("⑦ 补纹路", "透明留空，不补纹路", []);
  const b = c.backdrop;
  if (b === null) throw new Error("backdropStep: a filled artwork has no backdrop");
  return step(
    "⑦ 补纹路",
    `${backdropSummary(b.params)}；${b.picture.hit ? "命中" : "未命中"}画面规格，量了 ${b.tried.length} 个候选`,
    [backdropChart(b), fold("明细", [backdropTable(b, c, size)])],
  );
}

// ─── ⑧ 画面指标 ───

const PICTURE_TITLES: Readonly<Record<PictureKey, string>> = {
  narrow: "窄口率",
  occluded_share: "遮挡占比",
  noise: "孤点率",
  fidelity: "保真分",
};
const PICTURE_MEANINGS: Readonly<Record<PictureKey, string>> = {
  narrow: "画面层模拟里可选颜色不超过 2 种的步数占比",
  occluded_share: "被别色挡住、自己剥不到的珠子占比",
  noise: "四邻都不同色的珠子占比",
  fidelity: "切格时前景的像素一致率",
};
/** 进损失的四项都是比例。 */
const pictureValue = (_key: PictureKey, v: number) => percent(v);
const intervalText = (key: PictureKey, [lo, hi]: readonly [number, number]) =>
  `${pictureValue(key, lo)}–${pictureValue(key, hi)}`;
const pictureIn = (p: PictureAssessment) => PICTURE_KEYS.filter((k) => p.gaps[k] === 0).length;
const profileTitle = (p: PictureAssessment) =>
  p.resolved.model.profiles[p.resolved.profile]?.title ?? p.resolved.profile;

/** 结论表的画面规格行：阶段 1 只记录，不参与挑选（B2-0006 §8）。 */
const pictureRow = (p: PictureAssessment) => ({
  metric: `画面规格「${p.resolved.spec.title}」（只记录）`,
  requirement: `${PICTURE_KEYS.length} 项都在画面区间「${profileTitle(p)}」内`,
  actual: `${pictureIn(p)} / ${PICTURE_KEYS.length} 项在内，损失 ${p.loss}`,
  verdict: p.hit ? "命中" : "未命中",
});

/** 图上的横轴范围：区间画成 0–1，读数离得太远时贴边，悬停看实际值。 */
const POSITION_MIN = -1;
const POSITION_MAX = 2;

/** 每项读数在本项区间里的相对位置：区间下沿 = 0、上沿 = 1；各项区间不同，换算后同画一张图。 */
function pictureChart(p: PictureAssessment): ChartBlock {
  const rows = [...PICTURE_KEYS].reverse();
  const point = (key: PictureKey) => {
    const [lo, hi] = p.resolved.intervals[key];
    const position = (p.values[key] - lo) / (hi - lo);
    return {
      x: Math.min(POSITION_MAX, Math.max(POSITION_MIN, round2(position))),
      y: PICTURE_TITLES[key],
      note: `${PICTURE_MEANINGS[key]}：${pictureValue(key, p.values[key])}，区间 ${intervalText(key, [lo, hi])}${
        p.gaps[key] === 0
          ? ""
          : `，越界 ${round2(p.gaps[key])} 个尺度（尺度 ${pictureValue(key, p.resolved.model.scale[key])}）`
      }`,
    };
  };
  const inside = rows.filter((k) => p.gaps[k] === 0);
  const outside = rows.filter((k) => p.gaps[k] > 0);
  return {
    kind: "CHART",
    title: "各项读数在画面区间里的位置",
    summary: `${pictureIn(p)} / ${PICTURE_KEYS.length} 项在区间内${
      outside.length === 0 ? "" : `；越界：${outside.map((k) => PICTURE_TITLES[k]).join("、")}`
    }；色带是区间（下沿 0、上沿 1）`,
    x: { title: "在区间里的位置", scale: "NUMBER", min: POSITION_MIN, max: POSITION_MAX },
    y: { title: "指标", scale: "CATEGORY", categories: rows.map((k) => PICTURE_TITLES[k]) },
    bands: [{ axis: "X", from: 0, to: 1, name: `画面区间「${profileTitle(p)}」` }],
    series: [
      { name: "在区间内", mark: "POINT", points: inside.map(point) },
      { name: "越界", mark: "POINT", emphasis: "HIGHLIGHT", points: outside.map(point) },
    ].filter((x) => x.points.length > 0) as ChartBlock["series"],
  };
}

/** 查值明细（收起）：进损失的读数、区间与越界量，加只记录的读数。 */
function pictureTable(p: PictureAssessment, c: Chosen): TableBlock {
  const texture = textureOf(c.grid);
  return {
    kind: "TABLE",
    title: `画面模型「${p.resolved.model.title}」第 ${p.resolved.model.version} 版`,
    columns: [
      { key: "metric", label: "指标" },
      { key: "actual", label: "读数" },
      { key: "interval", label: "区间" },
      { key: "gap", label: "越界（尺度）" },
    ],
    rows: [
      ...PICTURE_KEYS.map((k) => ({
        metric: PICTURE_TITLES[k],
        actual: pictureValue(k, p.values[k]),
        interval: intervalText(k, p.resolved.intervals[k]),
        gap: round2(p.gaps[k]),
      })),
      { metric: "可选色（只记录）", actual: `${p.recorded.choice} 色`, interval: "—", gap: "—" },
      { metric: "最大块占比（只记录）", actual: percent(p.recorded.topRegion), interval: "—", gap: "—" },
      { metric: "每行颜色数（只记录）", actual: `${p.recorded.rowColors} 色`, interval: "—", gap: "—" },
      { metric: "平均色块（只记录）", actual: `${texture.meanRegion} 珠`, interval: "—", gap: "—" },
      { metric: "边界密度（只记录）", actual: percent(texture.edgeDensity), interval: "—", gap: "—" },
    ],
  };
}

function pictureStep(p: PictureAssessment, c: Chosen): ReportBlock {
  const summary = `${p.hit ? "命中" : "未命中"}画面规格「${p.resolved.spec.title}」：${pictureIn(p)} / ${PICTURE_KEYS.length} 项在内，损失 ${p.loss}；只记录，不参与挑选`;
  return step("⑧ 画面指标", summary, [pictureChart(p), fold("明细", [pictureTable(p, c)])]);
}

// ─── ⑨ 挑选 ───

/** ⑨ 挑选：各候选的保真分，类别名带颜色数；选用高亮，不准入的置灰；悬停看画面命中与损失。 */
function pickChart(candidates: readonly CandidateReport[], chosen: number, size: ArtSize): ChartBlock {
  const drawn = candidates.filter((c) => c.assessment.chosen !== null);
  const label = (c: CandidateReport) => `${c.name}（${colorsOf(c.assessment.chosen as Chosen)} 色）`;
  const point = (c: CandidateReport) => ({
    x: label(c),
    y: (c.assessment.chosen as Chosen).fidelity,
    note: [
      ...(c.assessment.problems.length === 0 ? [] : [`不准入：${c.assessment.problems.join("；")}`]),
      pictureNote(size, c.assessment.chosen as Chosen),
      readabilityNote(c.readability),
    ].join("\n"),
  });
  const pick = candidates[chosen] as CandidateReport;
  const admitted = (c: CandidateReport) => c.assessment.problems.length === 0;
  return {
    kind: "CHART",
    title: "候选的颜色数与保真分",
    summary: `准入的候选里按「保真分高 → 序号小」选用${pick.name}；画面命中与可读性只记录，不参与挑选`,
    x: { title: "候选（颜色数）", scale: "CATEGORY", categories: drawn.map(label) },
    y: { title: "保真分", scale: "PERCENT" },
    series: [
      { name: "选用", mark: "BAR", emphasis: "HIGHLIGHT", points: [point(pick)] },
      { name: "准入，未选", mark: "BAR", points: drawn.filter((c) => c !== pick && admitted(c)).map(point) },
      { name: "不准入", mark: "BAR", emphasis: "MUTED", points: drawn.filter((c) => !admitted(c)).map(point) },
    ].filter((x) => x.points.length > 0) as ChartBlock["series"],
  };
}

/** 候选的画面判定（悬停用）。 */
function pictureNote(size: ArtSize, c: Chosen): string {
  const p = assessPicture(c.grid, size, c.fidelity);
  return `画面：${p.hit ? "命中" : "未命中"}，损失 ${p.loss}`;
}

function pickStep(candidates: readonly CandidateReport[], chosen: number, size: ArtSize): ReportBlock {
  const pick = candidates[chosen] as CandidateReport;
  const pc = pick.assessment.chosen as Chosen;
  const admitted = candidates.filter((c) => c.assessment.problems.length === 0).length;
  if (candidates.length === 1) return step("⑨ 挑选", "只有 1 张候选，不挑", []);
  const summary = `${admitted} / ${candidates.length} 张准入，选用${pick.name}（${colorsOf(pc)} 色，保真分 ${percent(pc.fidelity)}）`;
  return step("⑨ 挑选", summary, [pickChart(candidates, chosen, size), ...problemList(candidates)]);
}

// ─── ⑩ 评审 · 可读性 ───

/** 图里类别名的长度上限（CHART 的名字 ≤ 80 字）；英文描述过长时截断。 */
const LABEL_MAX = 60;
const shortLabel = (s: ScoredLabel) => (s.label.length <= LABEL_MAX ? s.label : `${s.label.slice(0, LABEL_MAX - 1)}…`);

/** 选中候选概率最高的几条标签：真题材高亮，从上到下按概率降序。 */
function readabilityChart(r: Readability): ChartBlock {
  // 纵轴是类别时第一项在最下面，倒过来让概率最高的在最上面。
  const rows = [...r.top].reverse();
  const point = (s: ScoredLabel) => ({
    x: s.probability,
    y: shortLabel(s),
    ...(s.truth ? { note: `模型：${r.model}` } : {}),
  });
  return {
    kind: "CHART",
    title: "本机图文匹配模型认为它最像什么（标签都以 pixel art of 开头）",
    summary: `${readabilityVerdict(r)}：真题材${readabilityText(r)}；图中是概率最高的 ${Math.min(TOP_LABELS, r.labels)} 条${r.rank > TOP_LABELS ? "，另补真题材" : ""}`,
    x: { title: "概率", scale: "PERCENT" },
    y: { title: "标签", scale: "CATEGORY", categories: rows.map(shortLabel) },
    series: [
      { name: "干扰题材", mark: "BAR", points: rows.filter((s) => !s.truth).map(point) },
      { name: "真题材", mark: "BAR", emphasis: "HIGHLIGHT", points: rows.filter((s) => s.truth).map(point) },
    ],
  };
}

function reviewStep(candidates: readonly CandidateReport[], chosen: number): ReportBlock {
  const r = (candidates[chosen] as CandidateReport).readability;
  const title = "⑩ 评审 · 可读性";
  if (r === null) return step(title, "没有评审（生成时关了「评审可读性」，或凭证据重选）", []);
  if (r.status === "UNMEASURED") return step(title, `未测：${unmeasuredText(r.reason)}`, []);
  return step(title, `${readabilityVerdict(r)}：${readabilityText(r)}；只记录，不参与准入与挑选`, [
    readabilityChart(r),
  ]);
}

/** 整份报告；`chosen` 是选中候选的下标；`prompt` 为 null 时前三步写明「凭证据重选」（不知道原画面与提示词）。 */
export function artworkReport(
  size: ArtSize,
  candidates: readonly CandidateReport[],
  chosen: number,
  prompt: PromptRecord | null,
): ReportDocument {
  const pick = candidates[chosen] as CandidateReport;
  const picked = pick.assessment.chosen;
  if (picked === null) throw new Error(`artworkReport: ${pick.name} has no grid`);
  const picture = assessPicture(picked.grid, size, picked.fidelity);
  return {
    blocks: [
      conclusion(size, candidates, chosen, prompt, picture),
      drawStep(prompt),
      writeStep(prompt),
      promptStep(prompt),
      imageStep(candidates),
      cutStep(candidates, chosen),
      mergeStep(size, candidates, chosen),
      backdropStep(size, picked),
      pictureStep(picture, picked),
      pickStep(candidates, chosen, size),
      reviewStep(candidates, chosen),
    ],
  };
}

/** 失败详情末尾的提示词摘要（不含全文）：「画面：茶壶小船（fox + teapot）；提示词第 12 版」。 */
export function promptSummary(prompt: Pick<PromptRecord, "version" | "picture">): string {
  const { picture } = prompt;
  const source = picture.character === null ? "手写" : `${picture.character} + ${picture.pairing}`;
  return `画面：${picture.title}（${source}）；提示词第 ${prompt.version} 版`;
}

export const reportFile = (report: ReportDocument): ProducedFile => ({
  bytes: new TextEncoder().encode(JSON.stringify(report)),
  media_type: REPORT_MEDIA_TYPE,
});

/** 都不准入时的失败详情：逐张写明差在哪条。 */
export const rejectionDetail = (candidates: readonly CandidateReport[]): string =>
  candidates.map((c) => `${c.name}（${c.evidence_id}）：${c.assessment.problems.join("；")}`).join("\n");
