// 编排读取 G3 的任务声明。执行只查看 J2、J11 和实际直接子任务。
import type { components } from "@erp4/api-types";
import { apiUrl, type Command, Failure, flag, UsageError } from "./cli-types.ts";
import { request } from "./http.ts";

type Schemas = components["schemas"];
type Job = Schemas["Job"];
type JobType = Schemas["JobType"];

async function pages<T>(url: string, filters: Record<string, string> = {}): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; ; page++) {
    const query = new URLSearchParams({ ...filters, page_size: "200", page: String(page) });
    if (filters.parent_job_id) {
      query.append("visibility", "PUBLIC");
      query.append("visibility", "INTERNAL");
      query.append("sort", "created_at");
    }
    const data = (await request("GET", `${url}?${query}`)) as { items: T[]; total: number };
    out.push(...data.items);
    if (out.length >= data.total) return out;
    if (!data.items.length) throw new Failure("分页结果不完整，请重新读取");
  }
}

export const registeredJobTypes = (gameUrl: string) => pages<JobType>(gameUrl + "/job-types");

export const productionPlan: Command = {
  name: "production plan",
  usage: "production plan <游戏> [Job类型] [--json]",
  summary: "列出生产入口及规格，指定类型查看示例、检查点和可调用的子任务",
  options: { json: { type: "boolean" } },
  async run(call) {
    const [game, type, ...extra] = call.positionals;
    if (!game || extra.length) throw new UsageError(productionPlan.usage);
    const base = `${apiUrl(call.io.env)}/api/games/${encodeURIComponent(game)}`;
    const types = await registeredJobTypes(base);
    const methods = types
      .filter(
        (j) =>
          j.visibility === "PUBLIC" &&
          (type
            ? j.type === type
            : j.kind !== "OBJECT_ACTION" &&
              j.product_ids.length > 0 &&
              (j.production_method?.entry_type ?? j.type) === j.type),
      )
      .map(
        ({
          type,
          title,
          description,
          paid,
          product_ids,
          inputs,
          production_method,
          execution,
          steps,
          child_types,
          examples,
        }) => ({
          type,
          title,
          description,
          paid,
          product_ids,
          inputs,
          production_method,
          execution,
          steps,
          child_types,
          examples,
        }),
      );
    if (type && !methods.length) throw new UsageError(`没有对应的公开任务类型 ${type}`);
    if (flag(call, "json")) call.io.out(JSON.stringify(methods));
    else
      call.io.out(
        methods
          .flatMap((m) => {
            const axis = m.production_method?.axis;
            const lines = [`${m.title}  ${m.type}${m.paid ? " · 涉及付费" : ""}`];
            if (axis) lines.push(`  ${axis.title}  ${axis.values.map((v) => v.title).join(" · ")}`);
            if (m.production_method?.related_product_ids?.length)
              lines.push(`  关联目录  ${m.production_method.related_product_ids.join(" · ")}`);
            if (type) {
              const names = new Map(m.steps.map((s) => [`step:${s.key}`, s.title]));
              for (const child of m.child_types)
                names.set(`child:${child}`, types.find((t) => t.type === child)?.title ?? child);
              for (const example of m.examples ?? []) {
                lines.push(`  示例  ${example.title}  ${JSON.stringify(example.params)}`);
                for (const { source, target } of example.diagram?.edges ?? []) {
                  lines.push(`    ${names.get(source) ?? source} → ${names.get(target) ?? target}`);
                }
              }
              if (m.inputs.length)
                lines.push(`  原料  ${m.inputs.map((i) => `${i.role} (${i.product_id})`).join("、")}`);
              for (const step of m.steps) lines.push(`  检查点  ${step.title}  ${step.key}`);
              for (const child of m.child_types) {
                const task = types.find((entry) => entry.type === child);
                lines.push(`  子任务  ${task ? `${task.title}  ` : ""}${child}${task?.paid ? " · 可能付费" : ""}`);
              }
            }
            return lines;
          })
          .join("\n"),
      );
    return 0;
  },
};

function summary({ id, type, state, attempt, call_key, cost, started_at, finished_at, outputs, failure }: Job) {
  return {
    id,
    type,
    state,
    attempt,
    call_key,
    cost,
    started_at,
    finished_at,
    outputs,
    failure: failure ? { code: failure.code, title: failure.title } : null,
  };
}

export const jobTrace: Command = {
  name: "job trace",
  usage: "job trace <游戏> <job_id> [--json]",
  summary: "查看各次执行步骤和直接子任务当前状态",
  options: { json: { type: "boolean" } },
  async run(call) {
    const [game, id, ...extra] = call.positionals;
    if (!game || !id || extra.length) throw new UsageError(jobTrace.usage);
    const base = `${apiUrl(call.io.env)}/api/games/${encodeURIComponent(game)}/jobs`;
    const url = `${base}/${encodeURIComponent(id)}`;
    const job = (await request("GET", url)) as Job;
    const attempts = await pages<Schemas["JobAttempt"]>(`${url}/attempts`);
    const children = job.child_count ? (await pages<Job>(base, { parent_job_id: id })).map(summary) : [];
    if (flag(call, "json")) call.io.out(JSON.stringify({ job: summary(job), attempts, children }));
    else {
      const lines = [`${job.type}  ${id}  ${job.state}`];
      if (job.failure) lines.push(job.failure.title);
      for (const attempt of attempts) {
        lines.push(`第 ${attempt.attempt} 次尝试  ${attempt.state}`);
        const refs = new Map(
          attempt.topology.nodes.map((node) => [
            node.id,
            "call_key" in node ? node.call_key : (attempt.steps[node.step_index]?.name ?? node.id),
          ]),
        );
        for (const edge of attempt.topology.edges) lines.push(`  ${refs.get(edge.source)} → ${refs.get(edge.target)}`);
        for (const step of attempt.steps) {
          lines.push(`  ${step.name}  ${step.state}  ${step.started_at}${step.error ? ` · ${step.error.code}` : ""}`);
        }
      }
      if (children.length) {
        lines.push("直接子任务 · 当前状态（跨尝试）");
        for (const child of children) {
          lines.push(`  ${child.type}  ${child.call_key ?? ""}  ${child.state}  ${child.id}`);
        }
      }
      call.io.out(lines.join("\n"));
    }
    return 0;
  },
};
