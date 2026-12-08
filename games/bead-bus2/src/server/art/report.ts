// 画作报告（B2-0005 §4，ADR-0023 §2，`ReportDocument`）：结论常显——准入的「验收项 / 要求 / 实际 / 判定」表与来源一行；
// 其后按出图链路一步一节（① 抽签 → ② 写画面 → ③ 拼提示词 → ④ 生图与取景 → ⑤ 切格 → ⑥ 合并与点缀 → ⑦ 加工 →
// ⑧ 画面指标 → ⑨ 挑选 → ⑩ 评审 · 可读性），每节默认收起、标题后跟这一步的结果：件详情里每步一行、原地展开，报告整页全部展开。
// 能用图讲清楚的只给图、不再附表和文字（用户 2026-12-04「能用 echarts 讲清楚的,就省略表格和文字」）：切格、颜色构成、
// 挑选与可读性是图；查值用的明细（合并、写画面原样）在步里再收一层。没发生的步写明原因、不省略节；报告里不出现英文键
// （模型名、抽到的词与英文描述是原文）。
import {
  IMAGES_LIMITS,
  type ProducedFile,
  REPORT_MEDIA_TYPE,
  type ReportBlock,
  type ReportDocument,
  type z,
} from "@erp4/sdk";
import { PALETTE_SIZE } from "../../shared/limits.ts";
import { paletteColor } from "../../shared/palette.ts";
import type { ProcessParams } from "../job-schemas.ts";
import { type ChartBlock, percent, type TableBlock } from "../make/report-format.ts";
import { PAIRING_KINDS } from "../vocab.ts";
import { artworkPng } from "./artwork-file.ts";
import type { Grid } from "./image.ts";
import { CHAIN_PICK, FINAL_PICK, pickRef } from "./picks.ts";
import {
  assessPicture,
  CHOICE_KEYS,
  type ChoiceKey,
  isChoiceKey,
  PICTURE_KEYS,
  type PictureAssessment,
  type PictureKey,
  pictureModelRef,
} from "./picture/index.ts";
import {
  type Assessment,
  type ChainRecord,
  type Choice,
  chainName,
  type ProcessedCandidate,
  processedName,
} from "./pipeline.ts";
import { PROCESS_CRAFTS } from "./process/index.ts";
import { PROMPT_CRAFTS } from "./prompt/craft.ts";
import type { Draw, Picture } from "./prompt/picture.ts";
import { isReadable, type Readability, type ReadabilityReading, type ScoredLabel, TOP_LABELS } from "./review/index.ts";
import type { ArtSize } from "./sizes.ts";
import { textureOf } from "./texture.ts";

/** 这次加工的设置（生成参数 `process` 取默认后的值）与种子：报告写明链路怎么分支、怎么挑。 */
export type ProcessRecord = z.output<typeof ProcessParams> & { readonly seed: number };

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
  /** 每张原图一条：画风工艺（B2-0005 §3.5，R65）与全文，按原图顺序。 */
  readonly prompts: readonly {
    readonly craft: string;
    readonly craft_version: number;
    readonly prompt: string;
  }[];
}

/** 一张原图用的画风工艺。 */
export interface PromptCraftRef {
  readonly key: string;
  readonly version: number;
}

export interface CandidateReport {
  /** 原图名，如「原图 1」。 */
  readonly name: string;
  /** 证据 id。 */
  readonly evidence_id: string;
  /** 生图模型；凭证据重选时不知道，为 null。 */
  readonly model: string | null;
  /** 画风工艺；凭证据重选时不知道，为 null。 */
  readonly prompt_craft: PromptCraftRef | null;
  readonly assessment: Assessment;
  /** 可读性读数（B2-0005 §3.12），只评审选中的候选，记在它的原图上；没开开关、没选中或凭证据重选时为 null。 */
  readonly readability: ReadabilityReading | null;
}

type Chosen = NonNullable<Assessment["chosen"]>;

const round2 = (v: number) => Math.round(v * 100) / 100;
const colorName = (key: string) => `${paletteColor(key).title}（${key}）`;
const shiftText = ([dx, dy]: readonly [number, number]) =>
  dx === 0 && dy === 0 ? "不平移" : `横 ${dx > 0 ? "+" : ""}${dx}/3 格、纵 ${dy > 0 ? "+" : ""}${dy}/3 格`;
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

/** 「原图 1 · 补线 → 拆块 #2」。 */
const candidateName = (image: CandidateReport, c: ProcessedCandidate) => `${image.name} · ${processedName(c)}`;

function conclusion(
  size: ArtSize,
  candidates: readonly CandidateReport[],
  chosen: Choice,
  prompt: PromptRecord | null,
  picture: PictureAssessment,
): ReportBlock {
  const pick = candidates[chosen.image] as CandidateReport;
  const picked = pick.assessment.processed[chosen.candidate] as ProcessedCandidate;
  const source = [
    prompt === null ? "提示词：无（凭证据重选）" : `提示词：第 ${prompt.version} 版`,
    `画风工艺：${craftText(pick.prompt_craft)}`,
    `写画面模型：${orDash(prompt?.write?.model)}`,
    `生图模型：${orDash(pick.model)}`,
  ];
  return {
    kind: "SECTION",
    title: "结论",
    blocks: [
      {
        kind: "TABLE",
        title: `尺寸「${size.title}」（${size.composition === "SUBJECT" ? "单主体留空" : "铺满整张插画"}） · 准入通过 · 选用${candidateName(pick, picked)}`,
        columns: [
          { key: "metric", label: "验收项" },
          { key: "requirement", label: "要求" },
          { key: "actual", label: "实际" },
          { key: "verdict", label: "判定" },
        ],
        rows: [
          ...picked.checks.map((c) => ({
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
  const crafts = prompt.prompts.map((p) => `${PROMPT_CRAFTS.get(p.craft).title}（${p.craft}）`);
  return step(
    "③ 拼提示词",
    `第 ${prompt.version} 版，${prompt.colors} 色；${prompt.prompts.length} 张原图各用一种画法：${crafts.join("、")}`,
    prompt.prompts.map((p, index) => ({
      kind: "LIST" as const,
      title: `原图 ${index + 1} · ${PROMPT_CRAFTS.get(p.craft).title}（${PROMPT_CRAFTS.ref(p.craft, p.craft_version)}，${p.prompt.length} 字符；代码拼成：构图、颜色数、英文描述原文、画法与禁画项）`,
      entries: [p.prompt],
    })),
  );
}

// ─── ④ 生图与取景 · ⑤ 切格 · ⑥ 合并与点缀 ───

const craftText = (ref: PromptCraftRef | null) =>
  ref === null
    ? "—（凭证据重选）"
    : `${PROMPT_CRAFTS.get(ref.key).title}（${PROMPT_CRAFTS.ref(ref.key, ref.version)}）`;

function imageStep(size: ArtSize, candidates: readonly CandidateReport[]): ReportBlock {
  const models = [...new Set(candidates.map((c) => c.model ?? "未知（凭证据重选）"))].join("、");
  const frameRule = size.composition === "SUBJECT" ? "去背景，前景包围盒扩到预设宽高比" : "整图居中裁成预设宽高比";
  return step("④ 生图与取景", `${candidates.length} 张，${models}；取景：${frameRule}`, [
    {
      kind: "TABLE",
      columns: [
        { key: "name", label: "候选" },
        { key: "model", label: "生图模型" },
        { key: "craft", label: "画风工艺" },
        { key: "background", label: "四边主导色" },
        { key: "purity", label: "边缘同色比例" },
        { key: "share", label: "前景占比" },
        { key: "excluded", label: "不参与映射的近背景色" },
        { key: "frame", label: "取景（像素）" },
        { key: "evidence", label: "证据" },
      ],
      rows: candidates.map(({ name, model, prompt_craft, evidence_id, assessment: a }) => ({
        name,
        model: orDash(model),
        craft: craftText(prompt_craft),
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

function cutStep(candidates: readonly CandidateReport[], chosen: Choice): ReportBlock {
  const pick = candidates[chosen.image] as CandidateReport;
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
function compositionChart(size: ArtSize, grid: Chosen["grid"]): ChartBlock {
  const counts = new Map<string, number>();
  for (const ch of grid.rows.join("")) if (ch !== ".") counts.set(ch, (counts.get(ch) ?? 0) + 1);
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

function mergeStep(size: ArtSize, candidates: readonly CandidateReport[], chosen: Choice): ReportBlock {
  const pc = (candidates[chosen.image] as CandidateReport).assessment.chosen as Chosen;
  const summary = `选中原图：${mergeLine(size, pc)}；点缀色 ${pc.accents.length} 种；保真分 ${percent(pc.fidelity)}`;
  return step("⑥ 合并与点缀", summary, [
    compositionChart(size, pc.grid),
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

/** 结论表的可读性行：评审读数，只记录；不参与准入与挑选。模型名在 ⑩ 的图里悬停可见。 */
const readabilityRow = (r: ReadabilityReading) => ({
  metric: "可读性（评审，只记录）",
  requirement: "真题材在通用干扰题材里排第 1",
  actual: r.status === "UNMEASURED" ? unmeasuredText(r.reason) : readabilityText(r),
  verdict: readabilityVerdict(r),
});

// ─── ⑦ 加工 ───

/** 一个候选的格内颜色数。 */
const gridColorsOf = (grid: Grid) => new Set(grid.rows.join("").replaceAll(".", "")).size;
const gridColors = (c: ProcessedCandidate) => gridColorsOf(c.grid);

/** 回环停下的原因（中文）。 */
const STOP_TEXT: Readonly<Record<ProcessedCandidate["stop"], string>> = {
  HIT: "命中即停",
  NO_GAIN: "保留的状态不再更好，停",
  MAX_STEPS: "步数到上限",
  OFF: "回环关闭",
  NOT_ADMITTED: "固定段结果不准入，不回环",
};

/** 一条链路的加工步骤：固定段步与回环步分开写，回环步带步后损失，最后写停止原因。 */
const chainSteps = (c: ProcessedCandidate) => {
  const parts = c.steps.map((s) => `${s.source === "LOOP" ? `回环·${s.note}（损失 ${s.loss}）` : s.note}`);
  return [...parts, STOP_TEXT[c.stop]].join("；");
};

/** 一个网格作报告内嵌的小图（1 格 1 像素的 PNG，ADR-0023 §2 `INLINE`）。 */
const inlineGrid = (grid: Grid) =>
  ({ kind: "INLINE", media_type: "image/png", data: Buffer.from(artworkPng(grid)).toString("base64") }) as const;

/** 图下说明的上限是 200 字（ADR-0023 §2）：超出时截断并以「…」标明，全文在 ⑦ 的明细表里。 */
const clip = (text: string) => ([...text].length <= 200 ? text : `${[...text].slice(0, 199).join("")}…`);

/** 一条链路最终候选的判定（中文）。 */
const verdictOf = (c: ProcessedCandidate) =>
  c.duplicate_of !== null
    ? `同「${c.duplicate_of}」`
    : c.problems.length > 0
      ? `不准入：${c.problems.join("；")}`
      : c.hit
        ? "命中"
        : "准入";

/** 一组图超过一块的上限（ADR-0023 §2）时拆成几块，标题后标「（续）」。 */
function imageBlocks(title: string, images: readonly Extract<ReportBlock, { kind: "IMAGES" }>["images"][number][]) {
  const blocks: ReportBlock[] = [];
  for (let at = 0; at < images.length; at += IMAGES_LIMITS.images)
    blocks.push({
      kind: "IMAGES",
      title: at === 0 ? title : `${title}（续）`,
      images: images.slice(at, at + IMAGES_LIMITS.images),
    });
  return blocks;
}

/** 回环每步保留的状态（固定记录点）：每张原图一组，按链路、步、名次。 */
function keptImages(candidates: readonly CandidateReport[]): ReportBlock[] {
  return candidates.flatMap((image) =>
    imageBlocks(
      `${image.name} · 回环每步保留的状态`,
      image.assessment.chains.flatMap((chain) =>
        chain.rounds.flatMap((round) =>
          round.finalists.flatMap((f) =>
            f.kept === null || f.grid === null
              ? []
              : [
                  {
                    label: `${chainName(chain)} · 第 ${round.step} 步 · 第 ${f.kept} 名`,
                    caption: clip(`损失 ${f.loss} · ${f.note}`),
                    source: inlineGrid(f.grid),
                  },
                ],
          ),
        ),
      ),
    ),
  );
}

/** 回环每步入围的尝试（固定记录点）：一行一个，写出发状态、粗筛与细量的损失、是否降够、是否保留。 */
function roundsTable(candidates: readonly CandidateReport[]): TableBlock {
  const rows = candidates.flatMap((image) =>
    image.assessment.chains.flatMap((chain: ChainRecord) =>
      chain.rounds.flatMap((round) =>
        round.finalists.map((f) => ({
          chain: `${image.name} · ${chainName(chain)}`,
          step: `第 ${round.step} 步（过护栏 ${round.screened} 个）`,
          parent: `第 ${f.parent + 1} 名`,
          note: f.note,
          changed: f.changed,
          quick_loss: f.quick_loss,
          loss: f.loss,
          improved: f.improved ? "是" : "否",
          kept: f.kept === null ? "—" : `第 ${f.kept} 名`,
        })),
      ),
    ),
  );
  return {
    kind: "TABLE",
    title: "回环每步入围的尝试（损失降够才可能保留）",
    columns: [
      { key: "chain", label: "链路" },
      { key: "step", label: "步" },
      { key: "parent", label: "出发状态" },
      { key: "note", label: "尝试" },
      { key: "changed", label: "改动格" },
      { key: "quick_loss", label: "粗筛损失" },
      { key: "loss", label: "损失" },
      { key: "improved", label: "降够" },
      { key: "kept", label: "保留" },
    ],
    rows,
  };
}

/**
 * 链路记录（B2-0005 §4.5）：每张原图一组图——原图（证据）、切格合并后、每条链路交出的候选（选中的高亮）。由评估结果
 * 推出，固定记录点：增删工艺只改登记表，这里不改。
 */
function chainImages(candidates: readonly CandidateReport[], chosen: Choice): ReportBlock[] {
  return candidates.map((image, i) => {
    const craft =
      image.prompt_craft === null
        ? "画风工艺不明（凭证据重选）"
        : `画风工艺「${PROMPT_CRAFTS.get(image.prompt_craft.key).title}」`;
    const merged = image.assessment.chosen;
    return {
      kind: "IMAGES",
      title: `${image.name} · ${craft}`,
      images: [
        {
          label: "原图",
          ...(merged === null ? { caption: clip(`没切出网格：${image.assessment.problems.join("；")}`) } : {}),
          source: { kind: "EVIDENCE", evidence_id: image.evidence_id },
        },
        ...(merged === null
          ? []
          : [
              {
                label: "切格合并后",
                caption: `${gridColorsOf(merged.grid)} 色，保真分 ${percent(merged.fidelity)}`,
                source: inlineGrid(merged.grid),
              },
            ]),
        ...image.assessment.processed.map((c, k) => ({
          label: processedName(c),
          caption: clip(`损失 ${c.loss} · ${verdictOf(c)} · ${STOP_TEXT[c.stop]}`),
          ...(i === chosen.image && k === chosen.candidate ? { highlight: true } : {}),
          source: inlineGrid(c.grid),
        })),
      ],
    };
  });
}

/** ⑦ 加工：全部链路（原图 × 加工工艺 × 变体）的最终候选，一行一个：步骤、改动、颜色、画面读数、损失与准入；选中的标出。 */
function processStep(candidates: readonly CandidateReport[], chosen: Choice, process: ProcessRecord): ReportBlock {
  const rows = candidates.flatMap((image, i) =>
    image.assessment.processed.map((c, k) => ({
      name: `${i === chosen.image && k === chosen.candidate ? "★ " : ""}${candidateName(image, c)}`,
      steps: chainSteps(c),
      changed: c.changed === 0 ? "0" : `${c.changed} 格（${percent(c.changed_share)}）`,
      colors: gridColors(c),
      fidelity: percent(c.fidelity),
      choices: CHOICE_KEYS.map((k) => round2(c.values[k])).join(" / "),
      big_share: percent(c.values.big_share),
      occluded: percent(c.values.occluded_share),
      noise: percent(c.values.noise),
      loss: c.loss,
      verdict: verdictOf(c),
    })),
  );
  const total = rows.length;
  const distinct = candidates.reduce(
    (n, image) => n + image.assessment.processed.filter((c) => c.duplicate_of === null).length,
    0,
  );
  const crafts = process.crafts;
  const chains = candidates.reduce((n, image) => n + image.assessment.chains.length, 0);
  const looped = candidates.reduce(
    (n, image) => n + image.assessment.chains.reduce((m, c) => m + c.rounds.length, 0),
    0,
  );
  const variable = crafts.filter((key) => PROCESS_CRAFTS.get(key).meta.variable).length;
  const branches =
    variable === 0
      ? `${crafts.length} 个工艺`
      : `${crafts.length} 个工艺（${variable} 个各 ${process.variants} 个变体）`;
  const loop =
    process.loop_steps === 0
      ? "回环关闭"
      : `回环至多 ${process.loop_steps} 步、每步入围 ${process.loop_candidates} 个、保留 ${process.loop_keep} 个（链路内挑选「${CHAIN_PICK.title}」，${pickRef("chain_pick", CHAIN_PICK)}），共走 ${looped} 步`;
  const summary = `${candidates.length} 张原图 × ${branches} → ${chains} 条链路；${loop}；交出 ${total} 个候选（去重后 ${distinct} 个），按「${FINAL_PICK.title}」（${pickRef("final_pick", FINAL_PICK)}）挑；种子 ${process.seed}`;
  return step("⑦ 加工", summary, [
    ...chainImages(candidates, chosen),
    fold("工艺与链路明细", [
      {
        kind: "LIST",
        title: "加工工艺（各自写固定段与回环试哪些工序，回环按画面读数走）",
        entries: crafts.map((key) => `${PROCESS_CRAFTS.get(key).title}（${PROCESS_CRAFTS.ref(key)}）`),
      },
      {
        kind: "TABLE",
        title: "链路交出的候选（★ 为选中）",
        columns: [
          { key: "name", label: "候选" },
          { key: "steps", label: "加工" },
          { key: "changed", label: "改动" },
          { key: "colors", label: "颜色数" },
          { key: "fidelity", label: "保真分" },
          { key: "choices", label: "分支因子（开局 → 残局五段）" },
          { key: "big_share", label: "大区域占比" },
          { key: "occluded", label: "遮挡占比" },
          { key: "noise", label: "孤立像素率" },
          { key: "loss", label: "画面损失" },
          { key: "verdict", label: "判定" },
        ],
        rows,
      },
      ...keptImages(candidates),
      roundsTable(candidates),
    ]),
  ]);
}

// ─── ⑧ 画面指标 ───

const PICTURE_TITLES: Readonly<Record<PictureKey, string>> = {
  narrow: "低分支步占比",
  occluded_share: "遮挡占比",
  noise: "孤立像素率",
  fidelity: "保真分",
  top_region: "最大区域占比",
  row_colors: "每行颜色数",
  choice_1: "分支因子·开局",
  choice_2: "分支因子·前段",
  choice_3: "分支因子·中段",
  choice_4: "分支因子·后段",
  choice_5: "分支因子·残局",
  big_share: "大区域占比",
  locked: "门控占比",
  leak: "缺口敏感度",
  mean_region: "平均区域面积",
  pattern_kl: "局部模式 KL 散度",
  area_w1: "区域面积分布距离",
  flat_noise: "平坦区孤点占比",
  eff_colors: "有效色数",
  mirror: "左右镜像率",
  edge_de: "边界平均色差",
  hard_edges: "硬边占比",
};
const PICTURE_MEANINGS: Readonly<Record<PictureKey, string>> = {
  narrow: "画面层模拟里可选颜色不超过 2 种的步数占比",
  occluded_share: "被别色挡住、自己剥不到的珠子占比",
  noise: "四邻都不同色的珠子占比",
  fidelity: "合并后网格与原图的像素一致率（留空只算前景）；加工后扣掉换色造成的失真（相近色不算）",
  top_region: "最大同色连通块占全部珠子的比例；越高越是大片色块",
  row_colors: "每行里至少 2 珠的颜色数，按行平均；越高每层颜色越多",
  ...(Object.fromEntries(
    CHOICE_KEYS.map((k, b) => [
      k,
      `画面层模拟按进度分五段，第 ${b + 1} 段每步从底边够得到的颜色数的均值；越高这一层玩家可选越多`,
    ]),
  ) as Record<ChoiceKey, string>),
  big_share: "珠数超过 2 车的同色连通块合计占全部珠子；越高大片色块越多",
  locked: "被一种颜色单独围住、够不到底边的珠子占比（底行占四分之一以上的背景色、地面色不算锁）；越高画面里的锁越多",
  leak: "某种颜色补上 1–2 格断口后会新增锁住的珠子占比（取各色最大）；越高越是轮廓画了却没封口",
  mean_region: "珠子数 ÷ 同色连通块数；越小区域越碎、越多",
  pattern_kl: "2×2 窗同色关系的分布与竞品合并分布的双向 KL 散度；越小局部纹理越像竞品",
  area_w1: "按珠数加权的区域面积直方图（对数分桶）与竞品的一维 Wasserstein 距离；越小区域大小分布越像竞品",
  flat_noise: "孤立珠里四邻同为一种颜色的比例；越高越像往平坦色块里撒点",
  eff_colors: "exp(各色珠数的香农熵)；颜色多且用量均衡时大，几色独大时小",
  mirror: "左半边的珠子里与左右镜像位置同色的比例；越高越对称",
  edge_de: "四邻异色珠对的 CIEDE2000 平均值；越高相邻颜色对比越强",
  hard_edges: "四邻里有珠子与自己明度差 ≥ 25（L*）的珠子占比；越高明暗硬边铺得越满，主体越难跳出来",
};
/** 每行颜色数、有效色数与分段可选色是颜色数，其余是比例。 */
const isCount = (key: PictureKey) => key === "row_colors" || key === "eff_colors" || isChoiceKey(key);
/** 没有单位的距离（照原值显示）。 */
const isDistance = (key: PictureKey) => key === "pattern_kl" || key === "area_w1" || key === "edge_de";
const pictureValue = (key: PictureKey, v: number | null) =>
  v === null
    ? "缺项"
    : key === "mean_region"
      ? `${round2(v)} 珠`
      : isCount(key)
        ? `${round2(v)} 色`
        : isDistance(key)
          ? String(Math.round(v * 1000) / 1000)
          : percent(v);
const intervalText = (key: PictureKey, [lo, hi]: readonly [number, number]) =>
  isCount(key) && hi >= PALETTE_SIZE ? `≥ ${round2(lo)} 色` : `${pictureValue(key, lo)}–${pictureValue(key, hi)}`;
/** 进损失的项（按模型，缺项除外）、各项区间、越界量与尺度（模型登记时合格测试保证都在）。 */
const lossKeys = (p: PictureAssessment) => p.resolved.model.keys.filter((k) => p.values[k] !== null);
const intervalOf = (p: PictureAssessment, k: PictureKey) => p.resolved.intervals[k] ?? ([0, 1] as const);
const gapOf = (p: PictureAssessment, k: PictureKey) => p.gaps[k] ?? 0;
const pictureIn = (p: PictureAssessment) => lossKeys(p).filter((k) => gapOf(p, k) === 0).length;
const profileTitle = (p: PictureAssessment) =>
  p.resolved.model.profiles[p.resolved.profile]?.title ?? p.resolved.profile;

/** 结论表的画面规格行：不拦截，按损失参与挑选（B2-0006 §8，R62 阶段 2）。 */
const pictureRow = (p: PictureAssessment) => ({
  metric: `画面规格「${p.resolved.spec.title}」（按损失挑选）`,
  requirement: `${lossKeys(p).length} 项都在画面区间「${profileTitle(p)}」内`,
  actual: `${pictureIn(p)} / ${lossKeys(p).length} 项在内，损失 ${p.loss}`,
  verdict: p.hit ? "命中" : "未命中",
});

/** 图上的横轴范围：区间画成 0–1，读数离得太远时贴边，悬停看实际值。 */
const POSITION_MIN = -1;
const POSITION_MAX = 2;

/** 每项读数在本项区间里的相对位置：区间下沿 = 0、上沿 = 1；各项区间不同，换算后同画一张图。 */
function pictureChart(p: PictureAssessment): ChartBlock {
  const rows = [...lossKeys(p)].reverse();
  const point = (key: PictureKey) => {
    const [lo, hiRaw] = intervalOf(p, key);
    // 只有下沿的项（每行颜色数、分段可选色）：上沿画在下沿之上一个尺度处，越往右越好。
    const hi = isCount(key) && hiRaw >= PALETTE_SIZE ? lo + (p.resolved.model.scale[key] ?? 1) : hiRaw;
    const position = ((p.values[key] as number) - lo) / (hi - lo);
    return {
      x: Math.min(POSITION_MAX, Math.max(POSITION_MIN, round2(position))),
      y: PICTURE_TITLES[key],
      note: `${PICTURE_MEANINGS[key]}：${pictureValue(key, p.values[key])}，区间 ${intervalText(key, intervalOf(p, key))}${
        gapOf(p, key) === 0
          ? ""
          : `，越界 ${round2(gapOf(p, key))} 个尺度（尺度 ${pictureValue(key, p.resolved.model.scale[key] ?? 0)}）`
      }`,
    };
  };
  const inside = rows.filter((k) => gapOf(p, k) === 0);
  const outside = rows.filter((k) => gapOf(p, k) > 0);
  return {
    kind: "CHART",
    title: "各项读数在画面区间里的位置",
    summary: `${pictureIn(p)} / ${lossKeys(p).length} 项在区间内${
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
function pictureTable(p: PictureAssessment, grid: Chosen["grid"]): TableBlock {
  const texture = textureOf(grid);
  return {
    kind: "TABLE",
    title: `画面模型「${p.resolved.model.title}」（${pictureModelRef(p.resolved.model)}）`,
    columns: [
      { key: "metric", label: "指标" },
      { key: "actual", label: "读数" },
      { key: "interval", label: "区间" },
      { key: "gap", label: "越界（尺度）" },
    ],
    rows: [
      ...lossKeys(p).map((k) => ({
        metric: PICTURE_TITLES[k],
        actual: pictureValue(k, p.values[k]),
        interval: intervalText(k, intervalOf(p, k)),
        gap: round2(gapOf(p, k)),
      })),
      ...PICTURE_KEYS.filter((k) => !lossKeys(p).includes(k)).map((k) => ({
        metric: `${PICTURE_TITLES[k]}（只记录）`,
        actual: pictureValue(k, p.values[k]),
        interval: "—",
        gap: "—",
      })),
      { metric: "分支因子（只记录）", actual: `${p.recorded.choice} 色`, interval: "—", gap: "—" },
      { metric: "平均区域面积（只记录）", actual: `${texture.meanRegion} 珠`, interval: "—", gap: "—" },
      { metric: "边缘密度（只记录）", actual: percent(texture.edgeDensity), interval: "—", gap: "—" },
    ],
  };
}

function pictureStep(p: PictureAssessment, grid: Chosen["grid"]): ReportBlock {
  const summary = `选中候选${p.hit ? "命中" : "未命中"}画面规格「${p.resolved.spec.title}」：${pictureIn(p)} / ${lossKeys(p).length} 项在内，损失 ${p.loss}；不拦截，按损失参与挑选`;
  return step("⑧ 画面指标", summary, [pictureChart(p), fold("明细", [pictureTable(p, grid)])]);
}

// ─── ⑨ 挑选 ───

/** ⑨ 挑选：每个不重复候选的画面损失；选用高亮，不准入的置灰；悬停看加工、保真分与判定。 */
function pickChart(candidates: readonly CandidateReport[], chosen: Choice): ChartBlock {
  const all = candidates.flatMap((image, i) =>
    image.assessment.processed.flatMap((c, k) =>
      c.duplicate_of === null ? [{ image, c, chosen: i === chosen.image && k === chosen.candidate }] : [],
    ),
  );
  const label = ({ image, c }: (typeof all)[number]) => `${candidateName(image, c)}（${gridColors(c)} 色）`;
  const point = (x: (typeof all)[number]) => ({
    x: label(x),
    y: x.c.loss,
    note: [
      ...(x.c.problems.length === 0 ? [] : [`不准入：${x.c.problems.join("；")}`]),
      `画面：${x.c.hit ? "命中" : "未命中"}，损失 ${x.c.loss}；保真分 ${percent(x.c.fidelity)}；改动 ${percent(x.c.changed_share)}`,
    ].join("\n"),
  });
  const admitted = (x: (typeof all)[number]) => x.c.problems.length === 0;
  const pick = all.find((x) => x.chosen) as (typeof all)[number];
  return {
    kind: "CHART",
    title: "候选的画面损失",
    summary: `准入的候选里按「画面损失小 → 保真分高 → 原图序号小 → 候选序号小」选用${candidateName(pick.image, pick.c)}；网格相同的候选只画一次；可读性只记录，不参与挑选`,
    x: { title: "候选（颜色数）", scale: "CATEGORY", categories: all.map(label) },
    y: { title: "画面损失", scale: "NUMBER", min: 0 },
    series: [
      { name: "选用", mark: "BAR", emphasis: "HIGHLIGHT", points: [point(pick)] },
      { name: "准入，未选", mark: "BAR", points: all.filter((x) => !x.chosen && admitted(x)).map(point) },
      { name: "不准入", mark: "BAR", emphasis: "MUTED", points: all.filter((x) => !admitted(x)).map(point) },
    ].filter((x) => x.points.length > 0) as ChartBlock["series"],
  };
}

function pickStep(candidates: readonly CandidateReport[], chosen: Choice): ReportBlock {
  const pick = candidates[chosen.image] as CandidateReport;
  const picked = pick.assessment.processed[chosen.candidate] as ProcessedCandidate;
  const distinct = candidates.flatMap((image) => image.assessment.processed.filter((c) => c.duplicate_of === null));
  const admitted = distinct.filter((c) => c.problems.length === 0).length;
  const summary = `${admitted} / ${distinct.length} 个候选准入，选用${candidateName(pick, picked)}（${gridColors(picked)} 色，画面损失 ${picked.loss}，保真分 ${percent(picked.fidelity)}）`;
  return step("⑨ 挑选", summary, [pickChart(candidates, chosen), ...problemList(candidates)]);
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

function reviewStep(candidates: readonly CandidateReport[], chosen: Choice): ReportBlock {
  const r = (candidates[chosen.image] as CandidateReport).readability;
  const title = "⑩ 评审 · 可读性";
  if (r === null) return step(title, "没有评审（生成时关了「评审可读性」，或凭证据重选）", []);
  if (r.status === "UNMEASURED") return step(title, `未测：${unmeasuredText(r.reason)}`, []);
  return step(title, `${readabilityVerdict(r)}：${readabilityText(r)}；只记录，不参与准入与挑选`, [
    readabilityChart(r),
  ]);
}

/**
 * 整份报告；`chosen` 是选中的原图与加工候选；`process` 是加工设置与种子；`prompt` 为 null 时前三步写明「凭证据重选」
 * （不知道原画面与提示词）。
 */
export function artworkReport(
  size: ArtSize,
  candidates: readonly CandidateReport[],
  chosen: Choice,
  prompt: PromptRecord | null,
  process: ProcessRecord,
): ReportDocument {
  const pick = candidates[chosen.image] as CandidateReport;
  const picked = pick.assessment.processed[chosen.candidate];
  if (picked === undefined) throw new Error(`artworkReport: ${pick.name} has no candidate ${chosen.candidate}`);
  const picture = assessPicture(picked.grid, size, picked.fidelity);
  return {
    blocks: [
      conclusion(size, candidates, chosen, prompt, picture),
      drawStep(prompt),
      writeStep(prompt),
      promptStep(prompt),
      imageStep(size, candidates),
      cutStep(candidates, chosen),
      mergeStep(size, candidates, chosen),
      processStep(candidates, chosen, process),
      pictureStep(picture, picked.grid),
      pickStep(candidates, chosen),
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

/** 都不准入时的失败详情：逐张写明差在哪条（切出网格的，写各候选的问题，相同的问题只写一次）。 */
export const rejectionDetail = (candidates: readonly CandidateReport[]): string =>
  candidates
    .map((c) => {
      const problems =
        c.assessment.problems.length > 0
          ? c.assessment.problems
          : [...new Set(c.assessment.processed.flatMap((x) => x.problems))];
      return `${c.name}（${c.evidence_id}）：${problems.join("；")}`;
    })
    .join("\n");
