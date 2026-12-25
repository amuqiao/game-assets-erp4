// 一轮只负责向正式 API 交单。重建报告只读已记录的 Job，不购买也不改审核。
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { z } from "@erp4/sdk";
import { submitJob, waitJob } from "../../scripts/api.ts";
import { observe, reference } from "./series-data.ts";
import { type ExperimentRow, seriesHtml } from "./series-html.ts";
import { bindMaterials, newAttempt, planSchema, roundName, routes } from "./series-plan.ts";

const snapshot = z.strictObject({
  job_id: z.uuid(),
  subject: z.string(),
  type: z.string(),
  code: z.string(),
  title: z.string(),
  family: z.string(),
  refs: z.array(z.strictObject({ name: z.string(), url: z.url({ protocol: /^https$/ }), use: z.string() })),
});
const ledger = z.strictObject({ plan: planSchema, entries: z.array(snapshot) });
const read = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));
function write(path: string, content: string) {
  const tmp = path + "." + randomUUID() + ".tmp";
  writeFileSync(tmp, content, { flag: "wx" });
  renameSync(tmp, path);
}
function directory(root: string, name: string) {
  const folder = join(realpathSync(root), roundName.parse(name));
  if (!existsSync(folder)) mkdirSync(folder);
  if (realpathSync(folder) !== folder) throw Error("轮次目录不能是软链接");
  return folder;
}
export async function submitSeries(
  root: string,
  input: unknown,
  allowPaid: boolean,
  api = { submitJob, waitJob, observe },
) {
  const plan = planSchema.parse(input);
  const tasks = plan.cases.map((c) => ("job_id" in c ? null : newAttempt(c.route, c.params)));
  if (!allowPaid && tasks.some((t) => t?.paid))
    throw Error("计划包含可能付费的模型调用，须确认预算后显式传 --allow-paid");
  const folder = directory(root, plan.round);
  const path = join(folder, "jobs.json");
  const data = existsSync(path) ? ledger.parse(read(path)) : { plan, entries: [] as z.output<typeof snapshot>[] };
  if (JSON.stringify(data.plan) !== JSON.stringify(plan)) throw Error("轮次已有不同计划，请换一个 round");
  const save = () => write(path, JSON.stringify(data, null, 2));
  if (!existsSync(path)) save();
  const seen = new Set(data.entries.map((e) => e.job_id));
  for (const [i, c] of plan.cases.entries()) {
    const task = tasks[i];
    const prior = data.entries[i];
    if (prior) {
      if (task) await api.waitJob(prior.job_id, 1200000);
      continue;
    }
    let entry: z.input<typeof snapshot>;
    if ("job_id" in c) {
      const row = await api.observe(plan.round, c.subject, c.job_id);
      const { type, code, family, title, refs } = row;
      entry = { subject: c.subject, job_id: c.job_id, type, code, family, title, refs };
    } else {
      if (!task) throw Error("缺少已校验的路线");
      const { key, type, code, family, title, refs } = task.entry;
      const submitted = await api.submitJob(key, task.params, `art-series-${plan.round}-${i}`);
      entry = { subject: c.subject, job_id: submitted.id, type, code, family, title, refs };
    }
    if (seen.has(entry.job_id)) throw Error("重复记录 Job " + entry.job_id);
    data.entries.push(snapshot.parse(entry));
    seen.add(entry.job_id);
    save();
    if (task) await api.waitJob(entry.job_id, 1200000);
  }
}
export async function reportSeries(root: string, names: string[], reader = { observe, reference }) {
  const rows: ExperimentRow[] = [];
  const refs = new Set<string>();
  const seen = new Set<string>();
  for (const name of names) {
    const dir = directory(root, name);
    const { entries, plan } = ledger.parse(read(join(dir, "jobs.json")));
    if (plan.round !== name || entries.length !== plan.cases.length)
      throw Error("轮次不完整或名称不符，请按原计划续跑 " + name);
    for (const id of plan.references) refs.add(id);
    for (const e of entries) {
      if (seen.has(e.job_id)) throw Error("同一 Job 不可重复统计 " + e.job_id);
      seen.add(e.job_id);
      const row = await reader.observe(name, e.subject, e.job_id);
      if (row.type !== e.type) throw Error("任务类型和记录不一致 " + e.job_id);
      rows.push({ ...row, code: e.code, title: e.title, family: e.family, refs: e.refs });
    }
  }
  const pictures = [];
  for (const id of refs) pictures.push(await reader.reference(id));
  const folder = directory(root, names.length === 1 ? (names[0] as string) : "comparison");
  const html = join(folder, "index.html");
  write(
    join(folder, "results.json"),
    JSON.stringify(
      rows.map(({ original, guide, item, ...rest }) => {
        if (!item) return { ...rest, item: null };
        const { image, ...details } = item;
        return { ...rest, item: details };
      }),
      null,
      2,
    ),
  );
  write(html, seriesHtml(rows, pictures));
  return { html, attempts: rows.length, produced: rows.filter((r) => r.item !== null).length };
}
const help =
  "--list | --plan 文件 [--materials 题材与原料ID文件] [--submit [--allow-paid]] | --report 轮次 [--report 轮次...]";
if (import.meta.main) {
  const { values: v } = parseArgs({
    options: {
      list: { type: "boolean" },
      plan: { type: "string" },
      materials: { type: "string" },
      submit: { type: "boolean" },
      "allow-paid": { type: "boolean" },
      report: { type: "string", multiple: true },
      help: { type: "boolean" },
    },
  });
  if (v.help) console.log(help);
  else if (
    [v.list, v.plan, v.report].filter(Boolean).length !== 1 ||
    ((v.submit || v.materials) && !v.plan) ||
    (v["allow-paid"] && !v.submit)
  )
    throw Error(help);
  else if (v.list)
    console.log(
      JSON.stringify(
        routes.map(({ job, key, ...info }) => ({ ...info, examples: job.examples })),
        null,
        2,
      ),
    );
  else {
    const repo = realpathSync(fileURLToPath(new URL("../../../../", import.meta.url)));
    const root = join(repo, "var/scratch/games/pixel-bus/artwork-series");
    mkdirSync(root, { recursive: true });
    if (!realpathSync(root).startsWith(repo + sep)) throw Error("实验输出目录不可链接到仓库外");
    if (v.plan) {
      const template = planSchema.parse(read(v.plan));
      const plan = v.materials ? bindMaterials(template, read(v.materials)) : template;
      if (v.submit) {
        await submitSeries(root, plan, !!v["allow-paid"]);
        console.log(await reportSeries(root, [plan.round]));
      } else
        for (const c of plan.cases) {
          if ("job_id" in c) console.log(c.subject, "只读已有任务", c.job_id);
          else {
            const { entry, paid } = newAttempt(c.route, c.params);
            console.log(c.subject, entry.code, entry.type, paid ? "可能付费" : "不调用模型");
          }
        }
    } else if (v.report) console.log(await reportSeries(root, v.report));
  }
}
