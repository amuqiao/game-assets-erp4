// 画作报告（B2-0005 §4，ADR-0023 §2，`ReportDocument`）：结论常显——准入的「验收项 / 要求 / 实际 / 判定」表与画面读数、
// 来源一行；其后按出图链路一步一节（① 构思 → ② 扩写 → ③ 拼提示词 → ④ 生图与取景 → ⑤ 切格 → ⑥ 合并与点缀 →
// ⑦ 挑选），每节默认收起、标题后跟这一步的结果：件详情里每步一行、原地展开，报告整页全部展开。每步先小表，查值用的
// 大表与原样输出（扩写 JSON、各切法）在步里再收一层。没发生的步写明原因、不省略节；报告里不出现英文键（策略写中文名，
// 模型名是供应商的原文）。
import { type ProducedFile, REPORT_MEDIA_TYPE, type ReportBlock, type ReportDocument } from "@erp4/sdk";
import { paletteColor } from "../../shared/palette.ts";
import { percent, type TableBlock } from "../make/report-format.ts";
import type { Assessment } from "./pipeline.ts";
import { LAYERS, type Layer, type ScenePlan } from "./prompt/plan.ts";
import { PROMPT_STRATEGY_TITLES, type PromptStrategyName } from "./prompt/types.ts";
import { isReadable, type Readability, type ReadabilityReading } from "./review/index.ts";
import type { ArtSize } from "./sizes.ts";
import { textureOf } from "./texture.ts";

/** 一轮文本生成（构思 `brief` 或扩写 `expand_<n>`）：模型、推理强度、用量、输出原样（不可用时为 null）与校验原因。 */
export interface ExpansionRound {
  readonly key: string;
  readonly model: string | null;
  readonly reasoning_effort: string | null;
  readonly usage: {
    readonly input_tokens: number;
    readonly cached_input_tokens: number;
    readonly output_tokens: number;
    readonly reasoning_tokens: number;
  } | null;
  readonly output: unknown;
  readonly reasons: readonly string[];
}

/** 一张画作的提示词：策略与版本、各轮（构思的输出是文字）、合格的计划与最终提示词。 */
export interface PromptRecord {
  readonly strategy: PromptStrategyName;
  readonly version: number;
  readonly rounds: readonly ExpansionRound[];
  readonly plan: ScenePlan;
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
const strategyTitle = (p: PromptRecord) => `${PROMPT_STRATEGY_TITLES[p.strategy]} · 第 ${p.version} 版`;
const isBrief = (r: ExpansionRound) => typeof r.output === "string";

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
): ReportBlock {
  const pick = candidates[chosen] as CandidateReport;
  const picked = pick.assessment.chosen as Chosen;
  const texture = textureOf(picked.grid);
  const source = [
    prompt === null ? "提示词：无（凭证据重选）" : `提示词：${strategyTitle(prompt)}`,
    `扩写模型：${prompt === null ? "—" : orDash(lastExpansion(prompt)?.model)}`,
    `生图模型：${orDash(pick.model)}`,
  ];
  return {
    kind: "SECTION",
    title: "结论",
    blocks: [
      {
        kind: "TABLE",
        title: `尺寸「${size.title}」（${size.composition === "SUBJECT" ? "单主体留空" : "铺满场景"}） · 准入通过 · 选用${pick.name}`,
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
          ...(pick.readability === null ? [] : [readabilityRow(pick.readability)]),
        ],
      },
      {
        kind: "LIST",
        entries: [
          `画面：保真分 ${percent(picked.fidelity)}，边界密度 ${percent(texture.edgeDensity)}，平均色块 ${texture.meanRegion} 珠（只读数，不拦截）`,
          source.join("；"),
        ],
      },
    ],
  };
}

// ─── ① 构思 · ② 扩写 · ③ 拼提示词 ───

const expansionRounds = (p: PromptRecord) => p.rounds.filter((r) => !isBrief(r));
const lastExpansion = (p: PromptRecord) => expansionRounds(p).at(-1);

const usageLine = (r: ExpansionRound) =>
  r.usage === null
    ? `${orDash(r.model)}，推理 ${orDash(r.reasoning_effort)}`
    : `${orDash(r.model)}，推理 ${orDash(r.reasoning_effort)}，输入 ${r.usage.input_tokens} / 输出 ${r.usage.output_tokens} token`;

function briefStep(prompt: PromptRecord | null): ReportBlock {
  const brief = prompt?.rounds.find(isBrief);
  if (prompt === null) return step("① 构思", "凭证据重选，不知道原提示词", []);
  if (brief === undefined) return step("① 构思", `${PROMPT_STRATEGY_TITLES[prompt.strategy]}不构思`, []);
  return step("① 构思", usageLine(brief), [{ kind: "LIST", title: "美术指导构思", entries: [String(brief.output)] }]);
}

function roundsTable(rounds: readonly ExpansionRound[]): TableBlock {
  return {
    kind: "TABLE",
    title: "各轮（首版不计费，用量供手算）",
    columns: [
      { key: "key", label: "轮次" },
      { key: "model", label: "模型" },
      { key: "effort", label: "推理强度" },
      { key: "input", label: "输入 token" },
      { key: "cached", label: "缓存输入 token" },
      { key: "output", label: "输出 token" },
      { key: "reasoning", label: "推理 token" },
      { key: "check", label: "校验" },
    ],
    rows: rounds.map((r) => ({
      key: isBrief(r) ? "构思" : `扩写第 ${r.key.split("_")[1]} 轮`,
      model: orDash(r.model),
      effort: orDash(r.reasoning_effort),
      input: orDash(r.usage?.input_tokens),
      cached: orDash(r.usage?.cached_input_tokens),
      output: orDash(r.usage?.output_tokens),
      reasoning: orDash(r.usage?.reasoning_tokens),
      check: isBrief(r) ? "—" : r.reasons.length === 0 ? "合格" : r.reasons.join("；"),
    })),
  };
}

const LAYER_TITLE: Readonly<Record<Layer, string>> = { background: "远景", midground: "中景", foreground: "近景" };

/** 合格的计划：一层一组物体（位置、大小、压住谁、画法、颜色），点缀与场景描述另列。 */
function planBlocks(plan: ScenePlan): ReportBlock[] {
  const rows = LAYERS.flatMap((layer) =>
    (plan.layers[layer] ?? []).map((o) => ({
      layer: LAYER_TITLE[layer],
      name: o.name,
      place: `${o.position}，${o.size}`,
      overlaps: o.overlaps.length === 0 ? "—" : o.overlaps.join("、"),
      look: o.look,
      colors: o.colors.join("、"),
    })),
  );
  return [
    {
      kind: "TABLE",
      title: "场景计划",
      columns: [
        { key: "layer", label: "层" },
        { key: "name", label: "物体" },
        { key: "place", label: "位置与大小" },
        { key: "overlaps", label: "压住" },
        { key: "look", label: "画法" },
        { key: "colors", label: "颜色" },
      ],
      rows,
    },
    { kind: "LIST", title: "点缀", entries: plan.accents.length === 0 ? ["无"] : [...plan.accents] },
    { kind: "LIST", title: "场景描述", entries: [plan.scene_prompt] },
  ];
}

function expansionStep(prompt: PromptRecord | null): ReportBlock {
  if (prompt === null) return step("② 扩写", "凭证据重选，没有扩写", []);
  const rounds = expansionRounds(prompt);
  const last = rounds.at(-1) as ExpansionRound;
  const objects = LAYERS.reduce((n, layer) => n + (prompt.plan.layers[layer]?.length ?? 0), 0);
  const summary = `${rounds.length === 1 ? "1 轮合格" : `${rounds.length} 轮（第 ${rounds.length} 轮合格）`}；${objects} 个物体、${prompt.plan.accents.length} 处点缀；${orDash(last.model)}`;
  return step("② 扩写", summary, [
    roundsTable(prompt.rounds),
    ...planBlocks(prompt.plan),
    fold(
      "扩写 JSON 原样",
      rounds.map((r) => ({
        kind: "LIST",
        title: `扩写第 ${r.key.split("_")[1]} 轮`,
        entries: [r.output === null ? "（输出不可用）" : JSON.stringify(r.output)],
      })),
    ),
  ]);
}

function promptStep(prompt: PromptRecord | null): ReportBlock {
  if (prompt === null) return step("③ 拼提示词", "凭证据重选，不知道原提示词", []);
  return step("③ 拼提示词", `${strategyTitle(prompt)}，${prompt.prompt.length} 字符`, [
    { kind: "LIST", title: "最终提示词（代码按计划拼成，颜色数、块大小与禁画项由代码写入）", entries: [prompt.prompt] },
  ]);
}

// ─── ④ 生图与取景 · ⑤ 切格 · ⑥ 合并与点缀 ───

function imageStep(size: ArtSize, candidates: readonly CandidateReport[]): ReportBlock {
  const subject = size.composition === "SUBJECT";
  const models = [...new Set(candidates.map((c) => c.model ?? "未知（凭证据重选）"))].join("、");
  const frameRule = subject ? "主体包围盒扩到预设宽高比" : "中心最大裁切框";
  return step("④ 生图与取景", `${candidates.length} 张，${models}；取景：${frameRule}`, [
    {
      kind: "TABLE",
      columns: [
        { key: "name", label: "候选" },
        { key: "model", label: "生图模型" },
        { key: "background", label: "四边主导色" },
        { key: "purity", label: "边缘同色比例" },
        ...(subject
          ? [
              { key: "share", label: "主体占比" },
              { key: "excluded", label: "不参与映射的近背景色" },
            ]
          : []),
        { key: "frame", label: "取景（像素）" },
        { key: "evidence", label: "证据" },
      ],
      rows: candidates.map(({ name, model, evidence_id, assessment: a }) => ({
        name,
        model: orDash(model),
        background: a.background === null ? "—" : (a.background.hex ?? "透明"),
        purity: a.background === null ? "—" : percent(a.background.purity),
        ...(subject
          ? {
              share: a.subject_share === null ? "—" : percent(a.subject_share),
              excluded: a.excluded.length === 0 ? "无" : a.excluded.map(colorName).join("、"),
            }
          : {}),
        frame:
          a.frame === null
            ? "—"
            : `${round2(a.frame.w)}×${round2(a.frame.h)}，左上 (${round2(a.frame.x)}, ${round2(a.frame.y)})`,
        evidence: evidence_id,
      })),
    },
  ]);
}

function cutStep(candidates: readonly CandidateReport[], chosen: number): ReportBlock {
  const picked = (candidates[chosen] as CandidateReport).assessment;
  const pc = picked.chosen as Chosen;
  const agreements = picked.cuts.map((c) => c.agreement);
  const summary = `选用切法「${shiftText(pc.shift)}」，像素一致率 ${percent(Math.max(...agreements))}（${picked.cuts.length} 种切法 ${percent(Math.min(...agreements))}–${percent(Math.max(...agreements))}），量化后 ${pc.quantized_colors} 色`;
  return step("⑤ 切格", summary, [
    {
      kind: "TABLE",
      columns: [
        { key: "name", label: "候选" },
        { key: "shift", label: "选用切法" },
        { key: "agreement", label: "像素一致率" },
        { key: "colors", label: "量化后颜色数" },
      ],
      rows: candidates.map(({ name, assessment: a }) => {
        const c = a.chosen;
        const best =
          c === null ? undefined : a.cuts.find((x) => x.shift[0] === c.shift[0] && x.shift[1] === c.shift[1]);
        return {
          name,
          shift: c === null ? `没有切出网格：${a.problems.join("；") || "无可用切法"}` : shiftText(c.shift),
          agreement: best === undefined ? "—" : percent(best.agreement),
          colors: c === null ? "—" : c.quantized_colors,
        };
      }),
    },
    fold(
      "各切法明细（3 × 3 种亚格平移）",
      candidates
        .filter((c) => c.assessment.cuts.length > 0)
        .map(({ name, assessment: a }) => ({
          kind: "TABLE",
          title: name,
          columns: [
            { key: "shift", label: "亚格平移" },
            { key: "agreement", label: "像素一致率" },
            { key: "colors", label: "颜色数" },
          ],
          rows: a.cuts.map((c) => ({ shift: shiftText(c.shift), agreement: percent(c.agreement), colors: c.colors })),
        })),
    ),
  ]);
}

function mergeLine(size: ArtSize, c: Chosen): string {
  if (c.merges.length === 0) return `量化后 ${c.quantized_colors} 色，未超上限 ${size.colors.max}，无需合并`;
  const last = c.merges.at(-1) as Chosen["merges"][number];
  return `合并 ${c.merges.length} 次：${c.quantized_colors} → ${last.colors} 色`;
}

const accentLine = (size: ArtSize, c: Chosen) =>
  c.accents.length === 0
    ? `点缀色（珠子数少于 ${size.smax}）：无`
    : `点缀色（珠子数少于 ${size.smax}）${c.accents.length} 种：${c.accents.map((a) => `${paletteColor(a.key).title} ${a.beads}`).join("、")}`;

function mergeStep(size: ArtSize, candidates: readonly CandidateReport[], chosen: number): ReportBlock {
  const pc = (candidates[chosen] as CandidateReport).assessment.chosen as Chosen;
  const summary = `${mergeLine(size, pc)}；点缀色 ${pc.accents.length} 种；保真分 ${percent(pc.fidelity)}`;
  const blocks: ReportBlock[] = [];
  for (const { name, assessment: a } of candidates) {
    const c = a.chosen;
    if (c === null) continue;
    const prefix = candidates.length === 1 ? "" : `${name}：`;
    blocks.push({ kind: "LIST", entries: [`${prefix}${mergeLine(size, c)}`, `${prefix}${accentLine(size, c)}`] });
    if (c.merges.length > 0)
      blocks.push({
        kind: "TABLE",
        title: `${prefix}颜色合并（色差 × 边界惩罚）`,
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
      });
  }
  return step("⑥ 合并与点缀", summary, blocks);
}

// ─── 可读性（B2-0005 §3.12） ───

/** 可读性的读数文字：「第 k / n 名，概率 p」。 */
const readabilityText = (r: Readability) => `第 ${r.rank} / ${r.labels} 名，概率 ${percent(r.probability)}`;

/** 没测成的原因：常见失败码给出中文说明，其余原样写失败码。 */
const unmeasuredText = (code: string) =>
  code === "IMAGE_MATCHER_UNAVAILABLE" ? "本机没有图文匹配模型（运行 ./run.sh models）" : `子 Job 失败 ${code}`;

const readabilityVerdict = (r: ReadabilityReading) =>
  r.status === "UNMEASURED" ? "未测" : isReadable(r) ? "认得出" : "存疑";

/** 结论表的可读性行：评审读数，只记录，「存疑」即标黄；不参与准入与挑选。 */
const readabilityRow = (r: ReadabilityReading) => ({
  metric: "可读性（评审，只记录）",
  requirement: "真题材在通用干扰题材里排第 1",
  actual: r.status === "UNMEASURED" ? unmeasuredText(r.reason) : `${readabilityText(r)}（${r.model}）`,
  verdict: readabilityVerdict(r),
});

// ─── ⑦ 挑选 ───

function pickStep(candidates: readonly CandidateReport[], chosen: number): ReportBlock {
  const pick = candidates[chosen] as CandidateReport;
  const pc = pick.assessment.chosen as Chosen;
  const admitted = candidates.filter((c) => c.assessment.problems.length === 0).length;
  const summary =
    candidates.length === 1
      ? "只有 1 张候选，不挑"
      : `${admitted} / ${candidates.length} 张准入，选用${pick.name}（${colorsOf(pc)} 色，保真分 ${percent(pc.fidelity)}）`;
  if (candidates.length === 1) return step("⑦ 挑选", summary, []);
  const measured = candidates.some((c) => c.readability !== null);
  return step("⑦ 挑选", summary, [
    {
      kind: "LIST",
      entries: [
        measured
          ? "准入通过的候选里按「颜色数多 → 保真分高 → 序号小」排第一；可读性是评审读数，不参与挑选"
          : "准入通过的候选里按「颜色数多 → 保真分高 → 序号小」排第一",
      ],
    },
    {
      kind: "TABLE",
      columns: [
        { key: "name", label: "候选" },
        ...(measured ? [{ key: "readability", label: "可读性" }] : []),
        { key: "colors", label: "颜色数" },
        { key: "fidelity", label: "保真分" },
        { key: "verdict", label: "结论" },
      ],
      rows: candidates.map((c, i) => {
        const x = c.assessment.chosen;
        const verdict =
          i === chosen
            ? "选用"
            : c.assessment.problems.length === 0
              ? "准入，未选"
              : `不准入：${c.assessment.problems.join("；")}`;
        return {
          name: c.name,
          ...(measured
            ? {
                readability:
                  c.readability === null
                    ? "—"
                    : c.readability.status === "UNMEASURED"
                      ? `未测（${unmeasuredText(c.readability.reason)}）`
                      : `${readabilityVerdict(c.readability)}（${readabilityText(c.readability)}）`,
              }
            : {}),
          colors: x === null ? "—" : colorsOf(x),
          fidelity: x === null ? "—" : percent(x.fidelity),
          verdict,
        };
      }),
    },
  ]);
}

/** 整份报告；`chosen` 是选中候选的下标；`prompt` 为 null 时前三步写明「凭证据重选」（不知道原提示词）。 */
export function artworkReport(
  size: ArtSize,
  candidates: readonly CandidateReport[],
  chosen: number,
  prompt: PromptRecord | null,
): ReportDocument {
  const pick = candidates[chosen] as CandidateReport;
  if (pick.assessment.chosen === null) throw new Error(`artworkReport: ${pick.name} has no grid`);
  return {
    blocks: [
      conclusion(size, candidates, chosen, prompt),
      briefStep(prompt),
      expansionStep(prompt),
      promptStep(prompt),
      imageStep(size, candidates),
      cutStep(candidates, chosen),
      mergeStep(size, candidates, chosen),
      pickStep(candidates, chosen),
    ],
  };
}

/** 失败详情末尾的提示词摘要（不含全文；全文在扩写子 Job 的结果里）：「提示词：美术指导两步 · 第 4 版，构思 1 次，扩写 2 轮」。 */
export function promptSummary(prompt: Pick<PromptRecord, "strategy" | "version" | "rounds">): string {
  const briefs = prompt.rounds.filter(isBrief).length;
  const expansions = prompt.rounds.length - briefs;
  return `提示词：${[
    `${PROMPT_STRATEGY_TITLES[prompt.strategy]} · 第 ${prompt.version} 版`,
    ...(briefs === 0 ? [] : [`构思 ${briefs} 次`]),
    ...(expansions === 0 ? [] : [`扩写 ${expansions} 轮`]),
  ].join("，")}`;
}

export const reportFile = (report: ReportDocument): ProducedFile => ({
  bytes: new TextEncoder().encode(JSON.stringify(report)),
  media_type: REPORT_MEDIA_TYPE,
});

/** 都不准入时的失败详情：逐张写明差在哪条。 */
export const rejectionDetail = (candidates: readonly CandidateReport[]): string =>
  candidates.map((c) => `${c.name}（${c.evidence_id}）：${c.assessment.problems.join("；")}`).join("\n");
