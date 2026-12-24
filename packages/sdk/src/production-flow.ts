// 生产流程声明与证据绑定（ADR-0048），只描述工序，不参与 Job 执行。
import { z } from "zod";

export const FlowNodeSchema = z
  .strictObject({
    key: z.string().min(1),
    title: z.string().min(1),
    after: z.array(z.string().min(1)),
    kind: z.enum(["JOB", "STEP", "CHILD"]),
    child_types: z.array(z.string().min(1)).optional(),
    note: z.string().min(1).optional(),
    paid: z.boolean().optional(),
  })
  .meta({ id: "FlowNode" });

export type FlowNode = Readonly<Omit<z.input<typeof FlowNodeSchema>, "after" | "child_types">> & {
  readonly after: readonly string[];
  readonly child_types?: readonly string[] | undefined;
};

export const ProductionFlowSchema = z.array(FlowNodeSchema).min(1).meta({ id: "ProductionFlow" });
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
