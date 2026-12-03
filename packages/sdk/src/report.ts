// ReportDocument (ADR-0023 §2, ADR-0040 §1.3): report content as fixed data blocks, rendered by fixed components.
// The zod schema here is the only definition: the TS types are inferred from it, `items` generates OpenAPI from it, and
// production and import check report bytes against it before anything is stored (`reportProblems`).
import { z } from "zod";
import { CHART_AXIS_SCALES, CHART_EMPHASES, CHART_MARKS } from "./enums.ts";

/** Limits of one CHART block (ADR-0023 §2). */
export const CHART_LIMITS = {
  series: 8,
  points: 2000,
  bands: 4,
  rules: 50,
  categories: 200,
  name: 80,
  text: 200,
} as const;

const name = z.string().max(CHART_LIMITS.name);
const text = z.string().max(CHART_LIMITS.text);

const MetricBlock = z.strictObject({
  kind: z.literal("METRIC"),
  label: z.string(),
  value: z.union([z.number(), z.string()]),
  unit: z.string().optional(),
});
const TableColumn = z.strictObject({ key: z.string(), label: z.string() });
const TableBlock = z.strictObject({
  kind: z.literal("TABLE"),
  title: z.string().optional(),
  columns: z.array(z.union([TableColumn, TableColumn.extend({ format: z.literal("TAG"), tags: z.array(z.string()) })])),
  rows: z.array(z.record(z.string(), z.unknown())),
});
const ListBlock = z.strictObject({
  kind: z.literal("LIST"),
  title: z.string().optional(),
  entries: z.array(z.string()),
});

const ChartAxis = z.strictObject({
  title: name,
  scale: z.enum(CHART_AXIS_SCALES),
  min: z.number().optional(),
  max: z.number().optional(),
  categories: z.array(name).min(1).max(CHART_LIMITS.categories).optional(),
});
const ChartPoint = z.strictObject({
  x: z.union([z.number(), z.string()]),
  y: z.union([z.number(), z.string()]).nullable(),
  note: text.optional(),
});
const ChartSeries = z.strictObject({
  name,
  mark: z.enum(CHART_MARKS),
  emphasis: z.enum(CHART_EMPHASES).optional(),
  points: z.array(ChartPoint),
});
const ChartBand = z.strictObject({
  axis: z.enum(["X", "Y"]),
  from: z.number().optional(),
  to: z.number().optional(),
  name,
});
const ChartRule = z.strictObject({ axis: z.enum(["X", "Y"]), at: z.union([z.number(), z.string()]), name });

type Axis = z.output<typeof ChartAxis>;

/** The numeric range an axis shows: PERCENT defaults to [0, 1]; NUMBER only when given; CATEGORY has none. */
function rangeOf(axis: Axis): { min: number | undefined; max: number | undefined } {
  if (axis.scale === "CATEGORY") return { min: undefined, max: undefined };
  const base = axis.scale === "PERCENT" ? { min: 0, max: 1 } : { min: undefined, max: undefined };
  return { min: axis.min ?? base.min, max: axis.max ?? base.max };
}

const ChartBlock = z
  .strictObject({
    kind: z.literal("CHART"),
    title: name,
    summary: text,
    x: ChartAxis,
    y: ChartAxis,
    series: z.array(ChartSeries).min(1).max(CHART_LIMITS.series),
    bands: z.array(ChartBand).max(CHART_LIMITS.bands).optional(),
    rules: z.array(ChartRule).max(CHART_LIMITS.rules).optional(),
  })
  .superRefine((chart, ctx) => {
    const fail = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
    const axes = { X: chart.x, Y: chart.y } as const;
    for (const key of ["x", "y"] as const) {
      const axis = chart[key];
      if (axis.scale === "CATEGORY") {
        if (axis.categories === undefined) fail([key, "categories"], "CATEGORY 轴必须给 categories");
        else if (new Set(axis.categories).size !== axis.categories.length)
          fail([key, "categories"], "categories 不得重复");
        if (axis.min !== undefined || axis.max !== undefined) fail([key], "CATEGORY 轴不能给 min / max");
      } else {
        if (axis.categories !== undefined) fail([key, "categories"], "只有 CATEGORY 轴能给 categories");
        const { min, max } = rangeOf(axis);
        if (min !== undefined && max !== undefined && min >= max) fail([key], "min 必须小于 max");
      }
    }
    // A coordinate must fit its axis: a category on a CATEGORY axis, a number inside the range otherwise.
    const checkValue = (axisKey: "X" | "Y", value: unknown, path: (string | number)[]) => {
      const axis = axes[axisKey];
      if (axis.scale === "CATEGORY") {
        if (typeof value !== "string" || !(axis.categories ?? []).includes(value))
          fail(path, "须是该轴 categories 之一");
        return;
      }
      if (typeof value !== "number") {
        fail(path, "须是数值");
        return;
      }
      const { min, max } = rangeOf(axis);
      if ((min !== undefined && value < min) || (max !== undefined && value > max)) fail(path, "超出轴范围");
    };
    const barAxes = [chart.x, chart.y].filter((axis) => axis.scale === "CATEGORY").length;
    if (chart.series.some((s) => s.mark === "BAR") && barAxes !== 1) fail(["series"], "BAR 要求恰有一条 CATEGORY 轴");
    let total = 0;
    chart.series.forEach((series, si) => {
      total += series.points.length;
      series.points.forEach((point, pi) => {
        checkValue("X", point.x, ["series", si, "points", pi, "x"]);
        if (point.y === null) {
          if (series.mark !== "LINE") fail(["series", si, "points", pi, "y"], "只有 LINE 的 y 可为 null");
        } else checkValue("Y", point.y, ["series", si, "points", pi, "y"]);
      });
    });
    if (total > CHART_LIMITS.points) fail(["series"], `点合计 ${total} 超过上限 ${CHART_LIMITS.points}`);
    // The same point may not be both a normal and a highlighted point.
    const seen = new Map<string, string>();
    for (const [si, series] of chart.series.entries()) {
      if (series.emphasis === "MUTED") continue;
      const tier = series.emphasis === "HIGHLIGHT" ? "H" : "N";
      for (const [pi, point] of series.points.entries()) {
        if (point.y === null) continue;
        const key = JSON.stringify([point.x, point.y]);
        const other = seen.get(key);
        if (other !== undefined && other !== tier)
          fail(["series", si, "points", pi], "同一个点不能同时在普通序列与高亮序列里");
        seen.set(key, other ?? tier);
      }
    }
    chart.bands?.forEach((band, bi) => {
      if (band.from === undefined && band.to === undefined) fail(["bands", bi], "from 与 to 至少给一端");
      const axisKey = band.axis;
      if (axes[axisKey].scale === "CATEGORY") {
        fail(["bands", bi, "axis"], "区间带只能画在数值轴上");
        return;
      }
      if (band.from !== undefined) checkValue(axisKey, band.from, ["bands", bi, "from"]);
      if (band.to !== undefined) checkValue(axisKey, band.to, ["bands", bi, "to"]);
      if (band.from !== undefined && band.to !== undefined && band.from > band.to)
        fail(["bands", bi], "from 不得大于 to");
    });
    chart.rules?.forEach((rule, ri) => {
      checkValue(rule.axis, rule.at, ["rules", ri, "at"]);
    });
  });

type DeepReadonly<T> = T extends readonly (infer U)[]
  ? readonly DeepReadonly<U>[]
  : T extends object
    ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
    : T;

type ReportBlockValue =
  | z.output<typeof MetricBlock>
  | z.output<typeof TableBlock>
  | z.output<typeof ListBlock>
  | z.output<typeof ChartBlock>
  | {
      kind: "SECTION";
      title: string;
      summary?: string | undefined;
      collapsed?: boolean | undefined;
      blocks: ReportBlockValue[];
    };

/** A block as games write it (read-only: a built report is not edited afterwards). */
export type ReportBlock = DeepReadonly<ReportBlockValue>;

/** One block of a report (ADR-0023 §2); SECTION nests blocks. */
export const ReportBlockSchema: z.ZodType<ReportBlockValue> = z
  .discriminatedUnion("kind", [
    MetricBlock,
    TableBlock,
    ListBlock,
    ChartBlock,
    z.strictObject({
      kind: z.literal("SECTION"),
      title: z.string(),
      /** 一行结果：收起时也跟在标题后显示，几节收起排在一起就是整份报告的提纲。 */
      summary: z.string().min(1).max(CHART_LIMITS.text).optional(),
      collapsed: z.boolean().optional(),
      get blocks(): z.ZodArray<z.ZodType<ReportBlockValue>> {
        return z.array(ReportBlockSchema);
      },
    }),
  ])
  .meta({ id: "ReportBlock" });

/** The content of a report attachment whose media type is `application/vnd.erp4.report+json`. */
export const ReportDocumentSchema = z
  .strictObject({ blocks: z.array(ReportBlockSchema) })
  .meta({ id: "ReportDocument" });

export type ReportDocument = DeepReadonly<z.output<typeof ReportDocumentSchema>>;

/** Why report bytes are not a valid `ReportDocument`: one line per problem, with the field path (empty when valid). */
export function reportProblems(bytes: Uint8Array): string[] {
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (error) {
    return [`报告不是合法的 UTF-8 JSON：${error instanceof Error ? error.message : String(error)}`];
  }
  const result = ReportDocumentSchema.safeParse(json);
  if (result.success) return [];
  return result.error.issues.map((issue) => `${issue.path.join(".") || "(根)"}：${issue.message}`);
}
