// 一项是一次独立出画尝试，题意只负责对照，绝不注入 Job 参数或反推创意卡。
import { z } from "@erp4/sdk";
import { CHAIN_INFOS, CHAIN_JOBS } from "../../src/server/art/chains/index.ts";
import { artSplitOpenai, SPLIT_KEY } from "../../src/server/art/chains/pixel-openai/split.ts";
import { routeInfo } from "../../src/server/art/chains/routes.ts";
import { JOB_NAMESPACE } from "../../src/shared/game.ts";

const subject = z.string().trim().min(1).max(120);
const params = z.record(z.string(), z.unknown());
export const roundName = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/);
export const planSchema = z.strictObject({
  round: roundName.refine((name) => name !== "comparison", "comparison 仅用于多轮对照"),
  cases: z
    .array(
      z.union([
        z.strictObject({ subject, route: z.string(), params }),
        z.strictObject({ subject, job_id: z.uuid().toLowerCase() }),
      ]),
    )
    .min(1)
    .max(500)
    .refine((cases) => {
      const ids = cases.flatMap((c) => ("job_id" in c ? [c.job_id] : []));
      return new Set(ids).size === ids.length;
    }, "同一 Job 不可重复统计"),
  references: z.array(z.uuid().toLowerCase()).max(100).default([]),
});

export const routes = [...CHAIN_JOBS, artSplitOpenai]
  .map((job) => {
    const key = job.type.slice(JOB_NAMESPACE.length + 1);
    const info = CHAIN_INFOS.find((c) => c.key === key);
    if (!info && key !== SPLIT_KEY) throw Error("未登记画作路线 " + key);
    return { ...routeInfo(key), key, type: job.type, title: job.title, version: info?.version ?? null, job };
  })
  .sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true }));

export function newAttempt(route: string, input: Record<string, unknown>) {
  const entry = routes.find((r) => r.code === route);
  if (!entry) throw Error("未知出画路线 " + route);
  const { key, job } = entry;
  const p = params.parse(job.params.parse({ size: "s38x52", ...input }));
  if (p.size !== "s38x52" || p.usage === "reference" || ("count" in p && p.count !== 1))
    throw Error("每次实验仅允许一张 38×52 候选，参考图请填入 references");
  const replay =
    (["art_lab_bead", "art_lab_sketch"].includes(key) && typeof p.evidence === "string") ||
    (key === "art_lab_instruct" && typeof p.commands === "string");
  return { entry, params: p, paid: job.paid === true && !replay };
}

/** 模板只存题意。真实资源在本机显式绑定，最终写入轮次的仍是可独立重放的完整计划。 */
export function bindMaterials(plan: z.output<typeof planSchema>, raw: unknown) {
  const entries = z.record(subject, z.uuid()).parse(raw);
  const used = new Set<string>();
  const cases = plan.cases.map((c) => {
    if ("job_id" in c) return c;
    if (
      !["A1", "A2", "A3", "B3"].includes(c.route) ||
      "original" in c.params ||
      "reference" in c.params ||
      "evidence" in c.params
    )
      return c;
    const key = c.route === "B3" ? "reference" : "original";
    const id = entries[c.subject];
    if (!Object.hasOwn(entries, c.subject) || !id) throw Error(`缺少材料：${c.subject}（${key}）`);
    used.add(c.subject);
    return { ...c, params: { ...c.params, [key]: id } };
  });
  for (const name of Object.keys(entries)) if (!used.has(name)) throw Error(`材料未使用或已有绑定：${name}`);
  return { ...plan, cases };
}
