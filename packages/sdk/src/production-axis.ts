// 生产能力的比较维度，与实际参数枚举一致。
import { z } from "zod";
import type { AnyJobDeclaration } from "./jobs.ts";
import { jsonSchemaOf } from "./schema.ts";

export const ProductionAxisSchema = z
  .strictObject({
    key: z.string().min(1),
    title: z.string().min(1),
    parameter: z.string().min(1),
    values: z.array(z.strictObject({ value: z.string().min(1), title: z.string().min(1) })).min(1),
  })
  .meta({ id: "ProductionAxis" });
export type ProductionAxis = Readonly<Omit<z.input<typeof ProductionAxisSchema>, "values">> & {
  readonly values: readonly Readonly<z.input<typeof ProductionAxisSchema>["values"][number]>[];
};

/** 比较维度的支持项与实际参数枚举严格一致。 */
export function checkProductionAxis(axis: ProductionAxis, job: AnyJobDeclaration): void {
  const parsed = ProductionAxisSchema.parse(axis);
  const properties = jsonSchemaOf(job.params).properties as Record<string, Record<string, unknown>> | undefined;
  const parameter = properties?.[parsed.parameter];
  const options = parameter?.oneOf as { const?: unknown }[] | undefined;
  const values = options?.map((entry) => entry.const) ?? parameter?.enum;
  const declared = new Set(parsed.values.map((entry) => entry.value));
  if (
    !parsed.key.trim() ||
    !parsed.title.trim() ||
    new Set(parsed.values.map((entry) => entry.value)).size !== parsed.values.length ||
    !Array.isArray(values) ||
    values.length !== declared.size ||
    values.some((value) => typeof value !== "string" || !declared.has(value))
  )
    throw Error(`Invalid production axis: ${job.type}/${parsed.key}`);
}
