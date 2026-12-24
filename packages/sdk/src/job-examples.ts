// Job 的示例参数与编排说明随声明维护，执行仍由 Job 代码决定。
import { z } from "zod";
import type { AnyJobDeclaration } from "./jobs.ts";

const Reference = z.string().regex(/^(step|child):\S+$/);
export const JobExampleSchema = z
  .strictObject({
    title: z.string().min(1),
    params: z.record(z.string(), z.unknown()),
    diagram: z.strictObject({ edges: z.array(z.strictObject({ source: Reference, target: Reference })) }).optional(),
  })
  .meta({ id: "JobExample", description: "Job 声明的示例输入与可选编排示意，不触发执行" });

/** 示例通过真实参数合同校验，保留声明中的原始输入。示意图只允许引用已登记的检查点与子类型。 */
export function checkJobExamples(job: AnyJobDeclaration): void {
  const titles = new Set<string>();
  const references = new Set([
    ...(job.steps ?? []).map((step) => `step:${step.key}`),
    ...(job.kind === "BATCH" ? [job.entry_type] : job.execution === "ORCHESTRATED" ? job.child_types : []).map(
      (type) => `child:${type}`,
    ),
  ]);
  for (const example of job.examples ?? []) {
    try {
      JobExampleSchema.parse(example);
      z.record(z.string(), z.json()).parse(example.params);
      job.params.parse(example.params);
      if (!example.title.trim() || titles.has(example.title.trim())) throw Error("empty or duplicate title");
      titles.add(example.title.trim());
      const edges = new Set<string>();
      const successors = new Map<string, string[]>();
      for (const edge of example.diagram?.edges ?? []) {
        const key = JSON.stringify([edge.source, edge.target]);
        if (!references.has(edge.source) || !references.has(edge.target) || edges.has(key))
          throw Error("unknown reference or duplicate edge");
        edges.add(key);
        successors.set(edge.source, [...(successors.get(edge.source) ?? []), edge.target]);
      }
      const visited = new Set<string>();
      const active = new Set<string>();
      const visit = (key: string): void => {
        if (active.has(key)) throw Error("cyclic diagram");
        if (visited.has(key)) return;
        active.add(key);
        for (const next of successors.get(key) ?? []) visit(next);
        active.delete(key);
        visited.add(key);
      };
      for (const key of successors.keys()) visit(key);
    } catch (error) {
      throw Error(`Invalid job example: ${job.type}/${example.title}`, { cause: error });
    }
  }
}
