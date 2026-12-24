// 计划只读 G3。追溯只读受理快照、J11 和直接子任务，避免混用不同版本的工序。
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

function describe(flow: JobType["flow"]) {
  if (!flow) return ["未记录流程"];
  const names = new Map(flow.map((node) => [node.key, node.title]));
  return flow.map((node) => {
    const after = node.after.map((key) => names.get(key)).join(" + ");
    return `  ${after ? `${after} → ` : ""}${node.title}${node.paid ? "（可能付费）" : ""}${node.note ? ` · ${node.note}` : ""}`;
  });
}

export const productionPlan: Command = {
  name: "production plan",
  usage: "production plan <游戏> [Job类型] [--json]",
  summary: "列出生产入口及规格，指定类型查看工序和依赖",
  options: { json: { type: "boolean" } },
  async run(call) {
    const [game, type, ...extra] = call.positionals;
    if (!game || extra.length) throw new UsageError(productionPlan.usage);
    const base = `${apiUrl(call.io.env)}/api/games/${encodeURIComponent(game)}`;
    const methods = (await pages<JobType>(`${base}/job-types`))
      .filter(
        (j) =>
          j.visibility === "PUBLIC" &&
          (type
            ? j.type === type
            : j.kind !== "OBJECT_ACTION" &&
              j.product_ids.length > 0 &&
              (j.production_method?.entry_type ?? j.type) === j.type),
      )
      .map(({ type, title, description, paid, product_ids, inputs, production_method, flow }) => ({
        type,
        title,
        description,
        paid,
        product_ids,
        inputs,
        production_method,
        flow,
      }));
    if (type && !methods.length) throw new UsageError(`没有对应的公开任务类型 ${type}`);
    if (flag(call, "json")) call.io.out(JSON.stringify(methods));
    else
      call.io.out(
        methods
          .flatMap((m) => {
            const axis = m.production_method?.axis;
            const lines = [`${m.title}  ${m.type}${m.paid ? " · 涉及付费" : ""}`];
            if (axis) lines.push(`  ${axis.title}  ${axis.values.map((v) => v.title).join(" · ")}`);
            if (type) {
              if (m.inputs.length)
                lines.push(`  原料  ${m.inputs.map((i) => `${i.role} (${i.product_id})`).join("、")}`);
              lines.push(...describe(m.flow));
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
  summary: "查看受理时的生产流程、各次执行步骤和直接子任务当前状态",
  options: { json: { type: "boolean" } },
  async run(call) {
    const [game, id, ...extra] = call.positionals;
    if (!game || !id || extra.length) throw new UsageError(jobTrace.usage);
    const base = `${apiUrl(call.io.env)}/api/games/${encodeURIComponent(game)}/jobs`;
    const url = `${base}/${encodeURIComponent(id)}`;
    const job = (await request("GET", url)) as Job;
    const flow = job.basis.flow;
    const attempts = await pages<Schemas["JobAttempt"]>(`${url}/attempts`);
    const children = job.child_count ? (await pages<Job>(base, { parent_job_id: id })).map(summary) : [];
    if (flag(call, "json")) call.io.out(JSON.stringify({ job: summary(job), flow: flow ?? null, attempts, children }));
    else {
      const lines = [`${job.type}  ${id}  ${job.state}`, ...describe(flow)];
      if (job.failure) lines.push(job.failure.title);
      for (const attempt of attempts) {
        lines.push(`第 ${attempt.attempt} 次尝试  ${attempt.state}`);
        for (const step of attempt.steps) {
          const node = flow?.find((n) => n.kind === "STEP" && n.key === step.name);
          lines.push(
            `  ${node?.title ?? step.name}  ${step.state}  ${step.started_at}${step.error ? ` · ${step.error.code}` : ""}`,
          );
        }
      }
      if (children.length) {
        lines.push("直接子任务 · 当前状态（跨尝试）");
        for (const child of children) {
          const node = flow?.find((n) => n.kind === "CHILD" && n.child_types?.includes(child.type));
          lines.push(`  ${node?.title ?? child.type}  ${child.call_key ?? ""}  ${child.state}  ${child.id}`);
        }
      }
      call.io.out(lines.join("\n"));
    }
    return 0;
  },
};
