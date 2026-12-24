// 重测只追加一份可选的测量记录。同一原件与画作来源保持不变，旧件和已选册位不会发生替换。
import {
  defineJob,
  type GameContext,
  itemRef,
  type ProductionOutput,
  REPORT_MEDIA_TYPE,
  type ReportDocument,
  z,
} from "@erp4/sdk";
import { JOB_NAMESPACE } from "../shared/game.ts";
import { levelFacts, PALETTE, RULES_VERSION, readLevelText } from "../shared/index.ts";
import { hasReadings, levelMeasureTask, measureResultOf, readingAttributes } from "./index.ts";
import { detailsTable, percent } from "./make/report-format.ts";
import { DIFFICULTY_RULERS } from "./registries.ts";

const params = z
  .strictObject({
    measured_from: itemRef("level").meta({ title: "待重测关卡" }),
    artwork: itemRef("artwork").meta({ title: "原画作", description: "必须与关卡的直接来源一致" }),
    deep: z
      .boolean()
      .default(false)
      .meta({ title: "追加深度测量", description: "额外测量解法和信息代价，会增加计算时间。" }),
  })
  .meta({ "x-item-action": { product: "level", input: "measured_from", sources: ["artwork"] } });

// 只继承原批次身份和生产结论，不能把上次测得的可选读数带入新报告。
const inherited = new Set([
  "title",
  "mech_level",
  "spec_key",
  "spec_digest",
  "seed",
  "colors_source",
  "seat_cap",
  "spec_hit",
]);
export async function remeasure(
  ctx: Pick<GameContext<z.output<typeof params>>, "compute" | "readInput" | "fail">,
  p: z.output<typeof params>,
): Promise<ProductionOutput> {
  const source = await ctx.readInput("measured_from");
  const art = source.sources?.find((s) => s.role === "artwork");
  if (!art || art.item_id !== p.artwork)
    return ctx.fail("PIXEL_BUS_ARTWORK_NOT_ADMITTED", "原画作与待重测的关卡来源不一致");
  const original = readLevelText(
    new TextDecoder("utf-8", { fatal: true }).decode(source.content),
    PALETTE.map((c) => c.hex),
  );
  if (!original.ok) return ctx.fail("PIXEL_BUS_CONSTRAINT_UNMET", "关卡原件或解法回放无效");
  const level = original.level;
  const facts = levelFacts(level);
  if (facts.size === "custom") return ctx.fail("PIXEL_BUS_CONSTRAINT_UNMET", "未登记的网格");
  const model = source.attributes.difficulty_model;
  if (typeof model !== "string" || !DIFFICULTY_RULERS.keys.includes(model))
    return ctx.fail("PIXEL_BUS_CONSTRAINT_UNMET", "原测量模型未登记，不能重测");
  const ruler = DIFFICULTY_RULERS.get(model);
  // 同一内容、同一量尺使用同一组局次，避免反复抽种子挑选有利读数。
  const seed = BigInt("0x" + source.sha256.slice(0, 16)).toString();
  const { width, height, rows } = level.artwork;
  const output = await ctx.compute(levelMeasureTask, {
    grid: { width, height, rows },
    columns: level.columns,
    witness: level.witness,
    model: ruler.key,
    seed,
    deep: p.deep,
  });
  const measurement = measureResultOf(0, output);
  // 预算用尽也会形成记录，不能让自动分配从同一内容里重新挑中旧报告。
  const measured = hasReadings(measurement) ? measurement : null;
  const report = remeasureReport({
    counts: measured?.readings.l2,
    status: measurement.status,
    missing: output.precise.status === "SOLVED" ? output.precise.unknown : [],
    steps: facts.steps,
    model: `${ruler.title} v${ruler.version}`,
    deep: p.deep,
    itemId: source.item_id,
    sha256: source.sha256,
    seed,
  });
  return {
    items: [
      {
        attributes: {
          ...Object.fromEntries(Object.entries(source.attributes).filter(([key]) => inherited.has(key))),
          ...facts,
          teach_ok: facts.teach_ok && source.attributes.mech_level === "teach",
          teach_structure: facts.teach_ok,
          difficulty_model: ruler.key,
          difficulty_model_version: ruler.version,
          ...(measured
            ? readingAttributes(measured)
            : { title: "待核实 · " + String(source.attributes.title).slice(0, 72) }),
          readings_exact: measured !== null && measured.exact,
        },
        content: { media_type: source.media_type, bytes: source.content },
        report: { media_type: REPORT_MEDIA_TYPE, bytes: new TextEncoder().encode(JSON.stringify(report)) },
      },
    ],
  };
}

export const levelRemeasure = defineJob({
  type: JOB_NAMESPACE + ".level_remeasure",
  title: "重测关卡难度",
  description: "选择已有的关卡与原画作，重新验证并测量难度。保留关卡内容，生成一份可独立选用的测量结果。",
  kind: "PRODUCTION",
  execution: "LEAF",
  flow: [
    {
      key: "measure",
      title: "重新测量关卡",
      kind: "JOB",
      after: [],
      note: "读取原关卡并按当前测量依据精测，保留原关卡来源和新的报告。",
    },
  ],
  queue: "jobs.compute",
  product: "level",
  inputs: ["measured_from", "artwork"],
  max_items: 1,
  timeout_ms: 30 * 60_000,
  errors: ["PIXEL_BUS_ARTWORK_NOT_ADMITTED", "PIXEL_BUS_CONSTRAINT_UNMET"],
  params,
  execute: remeasure,
});

/** 标题与原生产命中保留批次语义，重测仅读本次读数。 */
export function remeasureReport({
  counts,
  status,
  steps,
  missing,
  model,
  deep,
  itemId,
  sha256,
  seed,
}: {
  counts: { wins: number; games: number } | undefined;
  status: ReturnType<typeof measureResultOf>["status"];
  steps: number;
  missing: readonly string[];
  model: string;
  deep: boolean;
  itemId: string;
  sha256: string;
  seed: string;
}): ReportDocument {
  return {
    blocks: [
      { kind: "METRIC", label: "本次模型胜率", value: counts ? percent(counts.wins / counts.games) : "待核实" },
      { kind: "METRIC", label: "胜局 / 总局", value: counts ? `${counts.wins} / ${counts.games}` : "—" },
      { kind: "METRIC", label: "派车步数", value: steps },
      {
        kind: "LIST",
        title: "关卡重测",
        entries: [
          ...(counts ? [] : ["本次读数待核实（" + status + "），不可按难度自动入册"]),
          ...missing.map((reason) => `缺少诊断 · ${reason}`),
          "难度模型 " + model + (deep ? " · 包含深测" : " · 常规测量"),
          "原生产命中保留原批次结论，选入草稿才切换测量记录。",
        ],
      },
      {
        kind: "SECTION",
        title: "测量依据",
        collapsed: true,
        blocks: [
          detailsTable([
            { label: "来源关卡", value: itemId },
            { label: "原件 SHA-256", value: sha256 },
            { label: "规则", value: RULES_VERSION },
            { label: "测量种子", value: seed },
          ]),
        ],
      },
    ],
  };
}
